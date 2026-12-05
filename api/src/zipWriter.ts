import fs from "fs";
import { PassThrough } from "stream";
import zlib from "zlib";

// Archivio ZIP in streaming, senza compressione (le foto JPEG non si comprimono oltre): ogni file è letto, scritto e
// dimenticato, così anche centinaia di foto non restano in memoria. Nomi in UTF-8 (bit 11). Un archivio resta sotto i
// 4 GB (niente ZIP64): chi lo usa divide le foto in parti.

// path: file su disco; data: contenuto già in memoria (per esempio un testo generato).
export type ZipEntry = { name: string; path?: string; data?: Buffer; date: Date };

function dosTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

export function zipStream(entries: ZipEntry[]): PassThrough {
  const out = new PassThrough();
  void (async () => {
    const central: Buffer[] = [];
    let offset = 0;
    const write = (b: Buffer) =>
      new Promise<void>((resolve) => {
        offset += b.length;
        if (out.write(b)) resolve();
        else out.once("drain", resolve);
      });
    try {
      for (const e of entries) {
        let data: Buffer;
        try {
          data = e.data ?? (await fs.promises.readFile(e.path ?? ""));
        } catch {
          continue; // file sparito: si salta
        }
        const name = Buffer.from(e.name, "utf8");
        const crc = zlib.crc32(data) >>> 0;
        const { time, date } = dosTime(e.date);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4); // versione necessaria
        local.writeUInt16LE(0x0800, 6); // nomi UTF-8
        local.writeUInt16LE(0, 8); // nessuna compressione
        local.writeUInt16LE(time, 10);
        local.writeUInt16LE(date, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(0, 28);
        const at = offset;
        await write(local);
        await write(name);
        await write(data);
        const cen = Buffer.alloc(46);
        cen.writeUInt32LE(0x02014b50, 0);
        cen.writeUInt16LE(20, 4);
        cen.writeUInt16LE(20, 6);
        cen.writeUInt16LE(0x0800, 8);
        cen.writeUInt16LE(0, 10);
        cen.writeUInt16LE(time, 12);
        cen.writeUInt16LE(date, 14);
        cen.writeUInt32LE(crc, 16);
        cen.writeUInt32LE(data.length, 20);
        cen.writeUInt32LE(data.length, 24);
        cen.writeUInt16LE(name.length, 28);
        cen.writeUInt32LE(at, 42);
        central.push(cen, name);
      }
      const start = offset;
      const dir = Buffer.concat(central);
      await write(dir);
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0);
      const count = central.length / 2;
      end.writeUInt16LE(count, 8);
      end.writeUInt16LE(count, 10);
      end.writeUInt32LE(dir.length, 12);
      end.writeUInt32LE(start, 16);
      await write(end);
      out.end();
    } catch (err) {
      out.destroy(err as Error);
    }
  })();
  return out;
}
