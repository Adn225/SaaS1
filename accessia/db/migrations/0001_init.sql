-- Accessia — schéma initial (PostgreSQL 14+)
-- Multi-tenant : toutes les tables métier portent org_id et sont filtrées par la couche d'accès.

-- ───────────────────────── Comptes, organisations, sessions ─────────────────────────
create table organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  kind        text not null default 'company' check (kind in ('company', 'partner')),
  parent_id   uuid references organizations(id) on delete set null, -- installateur gestionnaire
  timezone    text not null default 'Africa/Abidjan',
  settings    jsonb not null default '{}',
  created_at  timestamptz not null default now()
);
create index organizations_parent_idx on organizations(parent_id);

create table users (
  id            uuid primary key default gen_random_uuid(),
  email         text not null,
  password_hash text not null,
  full_name     text not null default '',
  created_at    timestamptz not null default now(),
  last_login_at timestamptz
);
create unique index users_email_idx on users (lower(email));

create table memberships (
  org_id     uuid not null references organizations(id) on delete cascade,
  user_id    uuid not null references users(id) on delete cascade,
  role       text not null check (role in ('owner', 'admin', 'operator', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index memberships_user_idx on memberships(user_id);

create table sessions (
  id         uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  user_id    uuid not null references users(id) on delete cascade,
  org_id     uuid not null references organizations(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index sessions_user_idx on sessions(user_id);

create table login_attempts (
  id         bigint generated always as identity primary key,
  email      text not null,
  ip         text,
  created_at timestamptz not null default now()
);
create index login_attempts_idx on login_attempts (lower(email), created_at);

-- ───────────────────────── Sites, passerelles, appareils, portes ─────────────────────────
create table sites (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  name       text not null,
  address    text not null default '',
  timezone   text,
  created_at timestamptz not null default now()
);
create index sites_org_idx on sites(org_id);

create table gateways (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  site_id      uuid references sites(id) on delete set null,
  name         text not null,
  token_hash   text not null unique,
  token_prefix text not null,
  version      text,
  last_seen_at timestamptz,
  created_at   timestamptz not null default now()
);
create index gateways_org_idx on gateways(org_id);

create table devices (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references organizations(id) on delete cascade,
  site_id       uuid references sites(id) on delete set null,
  name          text not null,
  -- direct : le cloud appelle l'ISAPI de l'appareil ; gateway : via l'agent sur site ; push_only : événements seuls
  connection    text not null default 'gateway' check (connection in ('direct', 'gateway', 'push_only')),
  gateway_id    uuid references gateways(id) on delete set null,
  host          text,
  port          int not null default 80,
  use_https     boolean not null default false,
  username      text not null default 'admin',
  password_enc  text,
  ingest_token  text not null unique,
  serial_no     text,
  model         text,
  firmware      text,
  mac           text,
  capabilities  jsonb not null default '{}',
  work_status   jsonb not null default '{}',
  is_attendance boolean not null default true,
  status        text not null default 'unknown' check (status in ('unknown', 'online', 'offline')),
  last_seen_at  timestamptz,
  last_event_at timestamptz,
  last_error    text,
  listener_configured_at timestamptz,
  created_at    timestamptz not null default now()
);
create index devices_org_idx on devices(org_id);
create index devices_gateway_idx on devices(gateway_id);

create table doors (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  device_id  uuid not null references devices(id) on delete cascade,
  door_no    int not null,
  name       text not null,
  direction  text not null default 'both' check (direction in ('in', 'out', 'both')),
  unique (device_id, door_no)
);
create index doors_org_idx on doors(org_id);

-- ───────────────────────── Personnes et identifiants ─────────────────────────
create table blobs (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  content_type text not null,
  bytes        bytea not null,
  created_at   timestamptz not null default now()
);
create index blobs_org_idx on blobs(org_id);

create table departments (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  parent_id  uuid references departments(id) on delete set null,
  name       text not null,
  created_at timestamptz not null default now()
);
create index departments_org_idx on departments(org_id);

create table persons (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references organizations(id) on delete cascade,
  employee_no     text not null,             -- identifiant ISAPI employeeNo (≤ 32 octets)
  first_name      text not null default '',
  last_name       text not null default '',
  department_id   uuid references departments(id) on delete set null,
  position        text not null default '',
  email           text not null default '',
  phone           text not null default '',
  gender          text check (gender in ('male', 'female')),
  user_type       text not null default 'normal' check (user_type in ('normal', 'visitor', 'blocklist')),
  valid_from      timestamptz not null default now(),
  valid_to        timestamptz not null default (now() + interval '10 years'),
  pin             text,
  is_device_admin boolean not null default false,
  status          text not null default 'active' check (status in ('active', 'resigned')),
  hired_on        date,
  resigned_on     date,
  photo_blob_id   uuid references blobs(id) on delete set null,
  notes           text not null default '',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (org_id, employee_no)
);
create index persons_org_name_idx on persons (org_id, lower(last_name), lower(first_name));
create index persons_dept_idx on persons(department_id);

create table cards (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  person_id  uuid not null references persons(id) on delete cascade,
  card_no    text not null,
  status     text not null default 'active' check (status in ('active', 'lost', 'disabled')),
  created_at timestamptz not null default now(),
  unique (org_id, card_no)
);
create index cards_person_idx on cards(person_id);

create table fingerprints (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  person_id  uuid not null references persons(id) on delete cascade,
  finger_no  int not null check (finger_no between 1 and 10),
  template   text not null,                  -- gabarit base64 renvoyé par CaptureFingerPrint
  quality    int,
  created_at timestamptz not null default now(),
  unique (person_id, finger_no)
);

-- ───────────────────────── Droits d'accès ─────────────────────────
create table schedules (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  name        text not null,
  -- { "mon": [["08:00","18:00"]], "tue": [...], ... } — 8 plages max par jour (limite ISAPI)
  week        jsonb not null default '{}',
  created_at  timestamptz not null default now()
);
create index schedules_org_idx on schedules(org_id);

create table access_levels (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  name        text not null,
  description text not null default '',
  schedule_id uuid references schedules(id) on delete set null, -- null = 24 h/24
  created_at  timestamptz not null default now()
);
create index access_levels_org_idx on access_levels(org_id);

create table access_level_doors (
  level_id uuid not null references access_levels(id) on delete cascade,
  door_id  uuid not null references doors(id) on delete cascade,
  primary key (level_id, door_id)
);
create index access_level_doors_door_idx on access_level_doors(door_id);

create table person_access_levels (
  person_id uuid not null references persons(id) on delete cascade,
  level_id  uuid not null references access_levels(id) on delete cascade,
  primary key (person_id, level_id)
);
create index person_access_levels_level_idx on person_access_levels(level_id);

create table department_access_levels (
  department_id uuid not null references departments(id) on delete cascade,
  level_id      uuid not null references access_levels(id) on delete cascade,
  primary key (department_id, level_id)
);

-- Correspondance planning → n° de modèle (UserRightPlanTemplate) sur chaque appareil. Le modèle 1 = 24 h/24.
create table device_schedule_slots (
  device_id    uuid not null references devices(id) on delete cascade,
  schedule_id  uuid not null references schedules(id) on delete cascade,
  template_no  int not null,
  queued_hash  text,          -- dernière version mise en file
  applied_hash text,          -- dernière version confirmée par l'appareil
  primary key (device_id, schedule_id),
  unique (device_id, template_no)
);

-- État de synchronisation personne × appareil (état désiré vs état appliqué)
create table person_device_sync (
  person_id    uuid not null references persons(id) on delete cascade,
  device_id    uuid not null references devices(id) on delete cascade,
  org_id       uuid not null references organizations(id) on delete cascade,
  employee_no  text not null,
  desired_hash text,           -- null = doit être retiré de l'appareil
  applied_hash text,
  status       text not null default 'pending' check (status in ('pending', 'synced', 'error')),
  error        text,
  updated_at   timestamptz not null default now(),
  primary key (person_id, device_id)
);
create index person_device_sync_device_idx on person_device_sync(device_id, status);

-- File de commandes vers les appareils (exécutée par le cloud en direct, ou par la passerelle)
create table device_tasks (
  id          bigint generated always as identity primary key,
  org_id      uuid not null references organizations(id) on delete cascade,
  device_id   uuid not null references devices(id) on delete cascade,
  kind        text not null,
  payload     jsonb not null default '{}',
  priority    int not null default 5,          -- 0 = immédiat (ouverture de porte)
  status      text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed')),
  attempts    int not null default 0,
  max_attempts int not null default 5,
  run_after   timestamptz not null default now(),
  dedupe_key  text,
  result      jsonb,
  error       text,
  created_by  uuid references users(id) on delete set null,
  created_at  timestamptz not null default now(),
  started_at  timestamptz,
  finished_at timestamptz
);
create index device_tasks_queue_idx on device_tasks (device_id, priority, id) where status = 'pending';
create index device_tasks_running_idx on device_tasks (device_id) where status = 'running';
create unique index device_tasks_dedupe_idx on device_tasks (device_id, dedupe_key) where status = 'pending' and dedupe_key is not null;
create index device_tasks_org_idx on device_tasks (org_id, id desc);

-- ───────────────────────── Événements et alarmes ─────────────────────────
create table events (
  id            bigint generated always as identity primary key,
  org_id        uuid not null references organizations(id) on delete cascade,
  device_id     uuid not null references devices(id) on delete cascade,
  site_id       uuid,
  occurred_at   timestamptz not null,
  received_at   timestamptz not null default now(),
  major         int not null,
  minor         int not null,
  category      text not null,       -- access_granted | access_denied | door | alarm | exception | operation | other
  severity      text not null,       -- info | warning | critical
  person_id     uuid references persons(id) on delete set null,
  employee_no   text,
  person_name   text,
  card_no       text,
  door_no       int,
  reader_no     int,
  verify_mode   text,
  attendance_status text,
  serial_no     bigint,
  temperature   real,
  mask          text,
  picture_blob_id uuid references blobs(id) on delete set null,
  raw           jsonb
);
create index events_org_time_idx on events (org_id, occurred_at desc);
create index events_org_cat_time_idx on events (org_id, category, occurred_at desc);
create index events_person_time_idx on events (person_id, occurred_at) where person_id is not null;
create index events_device_time_idx on events (device_id, occurred_at desc);
-- Anti-doublon : les appareils rejouent les événements (ANR / httpBroken, rattrapage par recherche AcsEvent)
create unique index events_dedupe_idx on events (device_id, serial_no, occurred_at) where serial_no is not null;

create table alarms (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  event_id     bigint references events(id) on delete cascade,
  device_id    uuid references devices(id) on delete cascade,
  title        text not null,
  severity     text not null,
  status       text not null default 'open' check (status in ('open', 'acknowledged')),
  note         text not null default '',
  acknowledged_by uuid references users(id) on delete set null,
  acknowledged_at timestamptz,
  created_at   timestamptz not null default now()
);
create index alarms_org_idx on alarms (org_id, status, created_at desc);

-- ───────────────────────── Temps de présence ─────────────────────────
create table timetables (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references organizations(id) on delete cascade,
  name             text not null,
  color            text not null default '#2f6fed',
  kind             text not null default 'normal' check (kind in ('normal', 'flexible')),
  start_time       time not null default '08:00',
  end_time         time not null default '17:00',   -- end < start = poste de nuit
  checkin_from     time not null default '05:00',   -- fenêtre de pointage d'entrée valide
  checkin_to       time not null default '12:00',
  checkout_from    time not null default '12:00',   -- fenêtre de pointage de sortie valide
  checkout_to      time not null default '23:59',
  late_grace_min   int not null default 0,
  early_grace_min  int not null default 0,
  absent_if_late_min  int,                          -- retard au-delà duquel la journée est « absent »
  absent_if_early_min int,
  break_min        int not null default 0,          -- pause déduite du temps travaillé
  min_work_min     int not null default 0,
  overtime_after_min int,                           -- seuil d'heures sup. après la fin de poste (null = désactivé)
  created_at       timestamptz not null default now()
);
create index timetables_org_idx on timetables(org_id);

create table shifts (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  name       text not null,
  -- 7 entrées lundi→dimanche : id d'horaire ou null (repos)
  pattern    jsonb not null default '[null,null,null,null,null,null,null]',
  created_at timestamptz not null default now()
);
create index shifts_org_idx on shifts(org_id);

create table shift_assignments (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references organizations(id) on delete cascade,
  shift_id      uuid not null references shifts(id) on delete cascade,
  person_id     uuid references persons(id) on delete cascade,
  department_id uuid references departments(id) on delete cascade,
  start_date    date not null,
  end_date      date,
  created_at    timestamptz not null default now(),
  check ((person_id is null) <> (department_id is null))
);
create index shift_assignments_org_idx on shift_assignments(org_id);

create table holidays (
  id      uuid primary key default gen_random_uuid(),
  org_id  uuid not null references organizations(id) on delete cascade,
  name    text not null,
  day     date not null,
  unique (org_id, day)
);

create table leaves (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  person_id  uuid not null references persons(id) on delete cascade,
  kind       text not null default 'conge',
  start_date date not null,
  end_date   date not null,
  note       text not null default '',
  created_at timestamptz not null default now()
);
create index leaves_person_idx on leaves(person_id, start_date);

-- Pointages manuels (correction d'oubli de badgeage)
create table manual_punches (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  person_id  uuid not null references persons(id) on delete cascade,
  at         timestamptz not null,
  reason     text not null default '',
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index manual_punches_person_idx on manual_punches(person_id, at);

create table attendance_days (
  org_id       uuid not null references organizations(id) on delete cascade,
  person_id    uuid not null references persons(id) on delete cascade,
  day          date not null,
  timetable_id uuid references timetables(id) on delete set null,
  status       text not null,     -- normal | late | early | late_early | absent | incomplete | leave | holiday | rest | unscheduled
  first_in     timestamptz,
  last_out     timestamptz,
  punches      int not null default 0,
  worked_min   int not null default 0,
  late_min     int not null default 0,
  early_min    int not null default 0,
  overtime_min int not null default 0,
  computed_at  timestamptz not null default now(),
  primary key (person_id, day)
);
create index attendance_days_org_day_idx on attendance_days (org_id, day);

-- ───────────────────────── Intégrations et audit ─────────────────────────
create table api_keys (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id) on delete cascade,
  name         text not null,
  key_hash     text not null unique,
  key_prefix   text not null,
  last_used_at timestamptz,
  created_at   timestamptz not null default now()
);

create table webhooks (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id) on delete cascade,
  url         text not null,
  secret      text not null,
  categories  text[] not null default '{}',  -- vide = toutes
  active      boolean not null default true,
  last_status int,
  last_error  text,
  last_sent_at timestamptz,
  created_at  timestamptz not null default now()
);
create index webhooks_org_idx on webhooks(org_id);

create table audit_logs (
  id         bigint generated always as identity primary key,
  org_id     uuid not null references organizations(id) on delete cascade,
  user_id    uuid references users(id) on delete set null,
  action     text not null,
  target     text not null default '',
  detail     jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_logs_org_idx on audit_logs (org_id, id desc);
