// multipart/form-data binaire : les terminaux envoient les événements avec photo sous cette forme (RFC 1867),
// et l'ISAPI l'exige pour l'envoi de photos de visage. Analyseur tolérant aux variantes Hikvision
// (Content-Disposition sans guillemets, fins de ligne LF seules).

export type Part = {
  name: string;
  filename?: string;
  contentType: string;
  headers: Record<string, string>;
  data: Buffer;
};

export function boundaryOf(contentType: string | null | undefined): string | null {
  const m = /boundary\s*=\s*(?:"([^"]+)"|([^;,\s]+))/i.exec(contentType ?? "");
  return m ? (m[1] ?? m[2]) : null;
}

export function parseMultipart(body: Buffer, boundary: string): Part[] {
  const delim = Buffer.from(`--${boundary}`);
  const parts: Part[] = [];
  let pos = body.indexOf(delim);
  while (pos >= 0) {
    let start = pos + delim.length;
    if (body[start] === 0x2d && body[start + 1] === 0x2d) break; // "--" final
    if (body[start] === 0x0d) start++;
    if (body[start] === 0x0a) start++;
    const next = body.indexOf(delim, start);
    const end = next < 0 ? body.length : next;

    // Séparation en-têtes / corps : première ligne vide (CRLFCRLF ou LFLF)
    let headerEnd = body.indexOf("\r\n\r\n", start);
    let sepLen = 4;
    const lf = body.indexOf("\n\n", start);
    if (headerEnd < 0 || headerEnd > end || (lf >= 0 && lf < headerEnd)) { headerEnd = lf; sepLen = 2; }
    if (headerEnd >= 0 && headerEnd < end) {
      const headers: Record<string, string> = {};
      for (const line of body.subarray(start, headerEnd).toString("utf8").split(/\r?\n/)) {
        const i = line.indexOf(":");
        if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
      }
      let dataEnd = end;
      if (body[dataEnd - 1] === 0x0a) dataEnd--;
      if (body[dataEnd - 1] === 0x0d) dataEnd--;
      const disp = headers["content-disposition"] ?? "";
      const name = /(?:^|[;\s])name\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(disp);
      const filename = /filename\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(disp);
      parts.push({
        name: name ? (name[1] ?? name[2]) : "",
        filename: filename ? (filename[1] ?? filename[2]) : undefined,
        contentType: (headers["content-type"] ?? "text/plain").split(";")[0].trim().toLowerCase(),
        headers,
        data: body.subarray(headerEnd + sepLen, Math.max(dataEnd, headerEnd + sepLen)),
      });
    }
    pos = next;
  }
  return parts;
}

export function buildMultipart(parts: { name: string; filename?: string; contentType: string; data: Buffer | string }[]): { body: Buffer; contentType: string } {
  const boundary = `----accessia${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  const chunks: Buffer[] = [];
  for (const p of parts) {
    const data = typeof p.data === "string" ? Buffer.from(p.data, "utf8") : p.data;
    chunks.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"${p.filename ? `; filename="${p.filename}"` : ""}\r\n` +
      `Content-Type: ${p.contentType}\r\nContent-Length: ${data.length}\r\n\r\n`,
    ));
    chunks.push(data, Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}
