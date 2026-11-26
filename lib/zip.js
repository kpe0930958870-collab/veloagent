// VeloAgent — เขียน/อ่านไฟล์ .zip ด้วย Node ล้วน (ไม่เรียก tar.exe)
// เหตุผล: tar.exe ของ Windows รับชื่อไฟล์ภาษาไทยผ่าน command line ไม่ได้ → ดาวน์โหลดชิ้นงานล้ม (2026-11-25)
// ชื่อไฟล์ในไฟล์ zip เก็บเป็น UTF-8 (ตั้ง flag bit 11) — Windows Explorer / 7-Zip แสดงภาษาไทยถูก
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

// zlib.crc32 มีใน Node 22+; สำรองไว้เผื่อรุ่นเก่า
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

// entries: [{ name: 'output/รายงาน.docx', file: 'C:\\...\\output\\รายงาน.docx' }]
export function writeZip(outPath, entries) {
  const fd = fs.openSync(outPath, 'w');
  const central = [];
  let offset = 0;
  const put = buf => { fs.writeSync(fd, buf); offset += buf.length; };
  try {
    for (const e of entries) {
      const data = fs.readFileSync(e.file);
      const st = fs.statSync(e.file);
      const name = Buffer.from(e.name.replace(/\\/g, '/'), 'utf-8');
      const crc = crc32(data);
      // ไฟล์ที่บีบอยู่แล้ว (png/jpg/docx/pdf/zip) มักบีบไม่ลง → เก็บแบบไม่บีบถ้าไม่เล็กลง
      const deflated = zlib.deflateRawSync(data, { level: 6 });
      const useDeflate = deflated.length < data.length;
      const body = useDeflate ? deflated : data;
      const { time, date } = dosTime(st.mtime);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(0x0800, 6);                 // UTF-8 file names
      local.writeUInt16LE(useDeflate ? 8 : 0, 8);
      local.writeUInt16LE(time, 10);
      local.writeUInt16LE(date, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(body.length, 18);
      local.writeUInt32LE(data.length, 22);
      local.writeUInt16LE(name.length, 26);
      local.writeUInt16LE(0, 28);
      const at = offset;
      put(local); put(name); put(body);
      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(20, 4);
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(0x0800, 8);
      cd.writeUInt16LE(useDeflate ? 8 : 0, 10);
      cd.writeUInt16LE(time, 12);
      cd.writeUInt16LE(date, 14);
      cd.writeUInt32LE(crc, 16);
      cd.writeUInt32LE(body.length, 20);
      cd.writeUInt32LE(data.length, 24);
      cd.writeUInt16LE(name.length, 28);
      cd.writeUInt32LE(at, 42);
      central.push(Buffer.concat([cd, name]));
    }
    const cdStart = offset;
    for (const c of central) put(c);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(central.length, 8);
    end.writeUInt16LE(central.length, 10);
    end.writeUInt32LE(offset - cdStart, 12);
    end.writeUInt32LE(cdStart, 16);
    put(end);
  } finally { fs.closeSync(fd); }
  return outPath;
}

// อ่านไฟล์เดียวจากใน zip (ใช้อ่าน word/document.xml ของ .docx) — คืน null ถ้าไม่มี/อ่านไม่ได้
export function readZipEntry(file, entryName) {
  let buf;
  try { buf = fs.readFileSync(file); } catch { return null; }
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf-8');
    if (name === entryName) {
      const ln = buf.readUInt16LE(lho + 26), lx = buf.readUInt16LE(lho + 28);
      const start = lho + 30 + ln + lx;
      const raw = buf.slice(start, start + csize);
      try { return method === 8 ? zlib.inflateRawSync(raw) : method === 0 ? raw : null; } catch { return null; }
    }
    p += 46 + nlen + xlen + clen;
  }
  return null;
}

// ข้อความใน .docx (ย่อหน้าละบรรทัด) — ให้ผู้คุมตรวจเนื้อหาเอกสารจริง ไม่ใช่โค้ดที่สร้างเอกสาร
export function docxText(file) {
  const xml = readZipEntry(file, 'word/document.xml');
  if (!xml) return '';
  return xml.toString('utf-8')
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// จำนวนหน้าของ PDF แบบประมาณ (นับวัตถุ /Type /Page) — 0 = ไฟล์เสีย/ว่าง
export function pdfPages(file) {
  let s;
  try { s = fs.readFileSync(file).toString('latin1'); } catch { return 0; }
  if (!s.startsWith('%PDF')) return 0;
  const pages = (s.match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
  if (pages) return pages;
  const counts = [...s.matchAll(/\/Type\s*\/Pages[\s\S]{0,200}?\/Count\s+(\d+)/g)].map(m => +m[1]);
  return counts.length ? Math.max(...counts) : 0;
}

export const isPathInside = (root, rel) => {
  const full = path.resolve(root, rel);
  return full.startsWith(path.resolve(root) + path.sep) ? full : null;
};
