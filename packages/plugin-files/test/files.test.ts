import { ConfigError, ConflictError, NotFoundError, streamToBytes } from "@quickben/core";
import { describe, expect, it, vi } from "vitest";

import { files, getFiles } from "../src";

import { bytes, databases, memory, setup, sum } from "./setup";

import type { FileLibrary, FileRef, FileRule, FilesOptions, MoveAllReport } from "../src";

const text = async (library: FileLibrary, ref: FileRef) =>
  new TextDecoder().decode(await streamToBytes((await library.open(ref)).body));

const scan = { store: "archive", key: "scan-1" };

describe.each(databases)("files on %s", (_name, database) => {
  it("stores, opens and deletes a file by its id", async () => {
    const t = await setup(database);
    const file = await t.files.put({ kind: "report", bytes: bytes("%PDF-1"), name: "a/May.pdf" });
    expect(file).toMatchObject({
      kind: "report",
      name: "May.pdf",
      mime: "application/pdf",
      size: 6,
    });
    expect(file.sha256).toHaveLength(64);
    const key = `report/${file.id}.pdf`;
    expect(file.copies).toEqual([
      { store: "main", key, state: "ready", original: true, verifiedAt: null, missingSince: null },
    ]);
    expect(await text(t.files, file.id)).toBe("%PDF-1");
    expect(await t.files.open({ store: "main", key })).toMatchObject({
      id: file.id,
      store: "main",
    });
    expect(await t.files.delete(file.id)).toEqual({ pending: 0 });
    expect(t.main.objects.size).toBe(0);
    expect(await t.files.info(file.id)).toBeNull();
    await expect(t.files.open(file.id)).rejects.toThrow(NotFoundError);
    expect(await t.files.delete(file.id)).toEqual({ pending: 0 });
  });

  it("opens a place that is not in the registry and does not register it", async () => {
    const t = await setup(database);
    await t.archive.storage.put(scan.key, bytes("scan"));
    expect(await text(t.files, scan)).toBe("scan");
    expect(await t.files.info(scan)).toBeNull();
    await expect(t.files.open({ ...scan, key: "none" })).rejects.toThrow(NotFoundError);
    await expect(t.files.open({ ...scan, store: "nowhere" })).rejects.toThrow(ConfigError);
    t.archive.broken.add("get");
    await expect(t.files.open(scan)).rejects.toThrow("get is broken");
  });

  it("registers a place with its first copy, then prefers the copy and falls back", async () => {
    const t = await setup(database);
    await t.archive.storage.put(scan.key, bytes("scan"), { contentType: "text/csv" });
    const file = await t.files.copy(scan, { kind: "scan", name: "Scan 1", key: "scans/1" });
    expect(file).toMatchObject({ name: "Scan 1", mime: "text/csv", size: 4 });
    expect(file.copies).toMatchObject([
      { ...scan, original: true, state: "ready", verifiedAt: expect.any(String) as string },
      { store: "main", key: "scans/1", original: false, state: "ready" },
    ]);
    expect((await t.files.copy(scan, { kind: "scan" })).id).toBe(file.id);
    expect(t.main.count("put")).toBe(1);

    expect((await t.files.open(scan)).store).toBe("main");
    t.main.broken.add("get");
    expect((await t.files.open(file.id)).store).toBe("archive");
    t.main.broken.clear();
    t.main.objects.clear();
    expect((await t.files.open(file.id)).store).toBe("archive");
    expect(t.logged).toEqual(["copy-failed", "copy-missing"]);
  });

  it("forgets a place without an object, and keeps one whose store fails", async () => {
    const t = await setup(database);
    await expect(t.files.copy(scan, { kind: "scan" })).rejects.toThrow(NotFoundError);
    expect(await t.files.info(scan)).toBeNull();
    await expect(t.files.copy(scan)).rejects.toThrow("Validation failed");

    await t.archive.storage.put(scan.key, bytes("scan"));
    t.archive.broken.add("get");
    await expect(t.files.copy(scan, { kind: "scan" })).rejects.toThrow("get is broken");
    t.archive.broken.clear();
    expect((await t.files.run()).resumed).toBe(0);
    t.minutes(6);
    expect((await t.files.run()).resumed).toBe(1);
    expect((await t.files.open(scan)).store).toBe("main");
  });

  it("copies once when two processes ask at the same time", async () => {
    const t = await setup(database);
    const other = await t.start();
    await t.archive.storage.put(scan.key, bytes("scan"));
    const results = await Promise.allSettled(
      [t.files, other.files, t.files].map((library) => library.copy(scan, { kind: "scan" })),
    );
    // One that starts after the copy is done gets the same file.
    const ids = results.flatMap((result) => (result.status === "fulfilled" ? result.value.id : []));
    expect(new Set(ids).size).toBe(1);
    for (const result of results) {
      if (result.status === "rejected") expect(result.reason).toBeInstanceOf(ConflictError);
    }
    expect([t.archive.count("get"), t.main.count("put")]).toEqual([1, 1]);
  });

  it("moves a file and deletes the old copy after the grace period", async () => {
    const t = await setup(database);
    const { id } = await t.files.put({ kind: "report", bytes: bytes("one") });
    const moved = await t.files.move(id, { to: "next" });
    expect(moved.copies).toMatchObject([
      { store: "next", original: true, state: "ready", verifiedAt: expect.any(String) as string },
      { store: "main", original: false, state: "retired" },
    ]);
    expect((await t.files.move(id, { to: "next" })).copies).toEqual(moved.copies);
    t.next.broken.add("get");
    expect((await t.files.open(id)).store).toBe("main");
    t.next.broken.clear();
    t.days(6);
    expect((await t.files.run()).deleted).toBe(0);
    t.days(2);
    expect((await t.files.run({ dryRun: true })).deleted).toBe(1);
    expect((await t.files.run()).deleted).toBe(1);
    expect(t.main.objects.size).toBe(0);
    expect(await text(t.files, id)).toBe("one");
  });

  it("moves a file back during the grace period", async () => {
    const t = await setup(database);
    const { id } = await t.files.put({ kind: "report", bytes: bytes("one") });
    await t.files.move(id, { to: "next" });
    const back = await t.files.move(id, { to: "main" });
    expect(back.copies.find(({ original }) => original)?.store).toBe("main");
    t.days(8);
    await t.files.run();
    expect([t.main.objects.size, t.next.objects.size]).toEqual([1, 0]);
  });

  it("makes an existing copy the original and leaves a read-only original where it is", async () => {
    const t = await setup(database);
    await t.archive.storage.put(scan.key, bytes("scan"));
    const { id } = await t.files.copy(scan, { kind: "scan" });
    const moved = await t.files.move(id, { to: "main" });
    expect(moved.copies).toMatchObject([
      { store: "archive", original: false, state: "ready" },
      { store: "main", original: true, state: "ready" },
    ]);
    expect(t.main.count("put")).toBe(1);
    await expect(t.files.move(id, { to: "archive" })).rejects.toThrow("read-only");
    expect(await t.files.delete(id)).toEqual({ pending: 0 });
    expect(t.archive.objects.size).toBe(1);
    expect(t.archive.count("delete")).toBe(0);
  });

  it("compares a registered copy with the original before it becomes the original", async () => {
    const t = await setup(database);
    const own = { store: "main", key: "old/1" };
    const { id } = await t.files.register({ kind: "scan", copies: [scan, own] });
    await t.archive.storage.put(scan.key, bytes("scan"));
    await t.main.storage.put(own.key, bytes("scan"));
    t.archive.broken.add("get");
    await expect(t.files.move(id, { to: "main" })).rejects.toThrow("get is broken");
    expect((await t.files.open(id)).store).toBe("main");
    t.archive.broken.clear();
    const moved = await t.files.move(id, { to: "main" });
    expect(moved.copies.find(({ original }) => original)).toMatchObject(own);
    expect(t.main.count("put")).toBe(1);
  });

  it("finishes a move that was cut, once, with two runs at the same time", async () => {
    const t = await setup(database);
    const { id } = await t.files.put({ kind: "report", bytes: bytes("one") });
    t.next.mode.put = "hang";
    void t.files.move(id, { to: "next" });
    await vi.waitFor(() => {
      expect(t.next.objects.size).toBe(1);
    });
    delete t.next.mode.put;
    const [a, b] = [await t.start(), await t.start()];
    const partial = await t.start({ stores: { next: t.next }, rules: {} });
    expect((await a.files.open(id)).store).toBe("main");
    expect((await a.files.run()).resumed).toBe(0);
    await expect(a.files.move(id, { to: "next" })).rejects.toThrow(ConflictError);
    t.minutes(16);
    // A process without the store of the original changes nothing.
    expect((await partial.files.run()).failures).toHaveLength(1);
    t.minutes(6);
    const reports = await Promise.all([a.files.run(), b.files.run()]);
    expect(sum(reports.map(({ resumed }) => resumed))).toBe(1);
    expect(reports.flatMap(({ failures }) => failures)).toEqual([]);
    expect(t.next.count("put")).toBe(2);
    expect((await a.files.open(id)).store).toBe("next");
    t.days(8);
    await Promise.all([a.files.run(), b.files.run()]);
    expect(t.main.count("delete")).toBe(1);
  });

  it("keeps the registry when the copy does not match the hash, and tries again", async () => {
    const t = await setup(database);
    const { id, copies } = await t.files.put({ kind: "report", bytes: bytes("one") });
    t.next.mode.put = "corrupt";
    await expect(t.files.move(id, { to: "next" })).rejects.toThrow("does not match the hash");
    expect((await t.files.info(id))?.copies).toMatchObject([
      { store: "main", original: true, state: "ready" },
      { store: "next", state: "copying" },
    ]);
    expect((await t.files.open(id)).store).toBe("main");
    t.minutes(6);
    expect((await t.files.run()).failures).toMatchObject([
      { operation: "copy", file: id, store: "next" },
    ]);
    delete t.next.mode.put;
    t.minutes(6);
    expect((await t.files.run()).resumed).toBe(0);
    t.minutes(6);
    expect((await t.files.run()).resumed).toBe(1);
    expect((await t.files.open(id)).store).toBe("next");
    const { key } = copies[0]!;
    await Promise.all([t.main, t.next].map(({ storage }) => storage.put(key, bytes("two"))));
    await expect(t.files.copy(id, { to: "third" })).rejects.toThrow('The copy in "next"');
  });

  it("keeps a failed delete pending and retries it, once, with two runs", async () => {
    const t = await setup(database);
    const other = await t.start();
    const { id, copies } = await t.files.put({ kind: "report", bytes: bytes("one") });
    t.main.broken.add("delete");
    expect(await t.files.delete(id)).toEqual({ pending: 1 });
    await expect(t.files.open(id)).rejects.toThrow(NotFoundError);
    const place = { store: "main", key: copies[0]!.key };
    await expect(t.files.open(place)).rejects.toThrow(NotFoundError);
    await expect(t.files.register({ kind: "report", copies: [place] })).rejects.toThrow(
      ConflictError,
    );
    t.minutes(6);
    expect((await t.files.run()).failures).toMatchObject([{ operation: "delete", file: id }]);
    t.main.broken.clear();
    t.minutes(11);
    const reports = await Promise.all([t.files.run(), other.files.run()]);
    expect(sum(reports.map(({ deleted }) => deleted))).toBe(1);
    expect(t.main.count("delete")).toBe(3);
    expect(t.main.objects.size).toBe(0);
  });

  it("deletes the object of a transfer that was writing when the file was deleted", async () => {
    const t = await setup(database);
    const { id } = await t.files.put({ kind: "report", bytes: bytes("one") });
    t.next.mode.put = "hang";
    void t.files.move(id, { to: "next" });
    await vi.waitFor(() => {
      expect(t.next.objects.size).toBe(1);
    });
    const other = await t.start();
    expect(await other.files.delete(id)).toEqual({ pending: 1 });
    expect([t.main.objects.size, t.next.objects.size]).toEqual([0, 1]);
    t.minutes(16);
    expect((await other.files.run()).deleted).toBe(1);
    expect(t.next.objects.size).toBe(0);
  });

  it("keeps one original when two moves of a file overlap", async () => {
    const t = await setup(database);
    await t.archive.storage.put(scan.key, bytes("scan"));
    const { id } = await t.files.register({ kind: "scan", copies: [scan] });
    const release = t.next.hold();
    const slow = t.files.move(id, { to: "next" });
    await vi.waitFor(() => {
      expect(t.next.count("put")).toBe(1);
    });
    await t.files.move(id, { to: "main" });
    release();
    const { copies } = await slow;
    expect(copies.filter(({ original }) => original)).toMatchObject([{ store: "next" }]);
    expect(copies.find(({ store }) => store === "main")?.state).toBe("retired");
  });

  it("deletes what a write leaves when it ends after its lease", async () => {
    const t = await setup(database);
    const { id } = await t.files.put({ kind: "report", bytes: bytes("one") });
    const release = t.next.hold();
    const slow = t.files.move(id, { to: "next" });
    await vi.waitFor(() => {
      expect(t.next.count("put")).toBe(1);
    });
    await t.files.delete(id);
    t.minutes(16);
    expect((await t.files.run()).deleted).toBe(1);
    release();
    await expect(slow).rejects.toThrow(ConflictError);
    expect(t.next.objects.size).toBe(0);
    expect(await t.qb.db.count({ collection: "file_copies" })).toBe(0);
  });

  it("deletes a file while two processes copy and delete it", async () => {
    const t = await setup(database);
    const other = await t.start();
    const { id } = await t.files.put({ kind: "report", bytes: bytes("one") });
    await Promise.allSettled([
      t.files.move(id, { to: "next" }),
      other.files.delete(id),
      t.files.delete(id),
    ]);
    t.minutes(16);
    await t.files.run();
    expect([t.main.objects.size, t.next.objects.size]).toEqual([0, 0]);
    expect(await t.files.info(id)).toBeNull();
  });

  it("deletes an upload that failed or never finished", async () => {
    const t = await setup(database);
    t.main.broken.add("put");
    await expect(t.files.put({ kind: "report", bytes: bytes("one") })).rejects.toThrow("broken");
    t.main.broken.clear();
    t.main.mode.put = "hang";
    void t.files.put({ kind: "report", bytes: bytes("two") });
    await vi.waitFor(() => {
      expect(t.main.objects.size).toBe(1);
    });
    const other = await t.start();
    t.minutes(16);
    await other.files.run();
    await other.files.run();
    expect(t.main.objects.size).toBe(0);
    expect(await other.qb.db.count({ collection: "files" })).toBe(0);
    expect(await other.qb.db.count({ collection: "file_copies" })).toBe(0);
  });

  it("registers files where they are", async () => {
    const t = await setup(database);
    const own = { store: "main", key: "old/1.pdf" };
    const [file, same] = await Promise.all([
      t.files.register({ kind: "scan", copies: [scan], name: "1.pdf" }),
      t.files.register({ kind: "scan", copies: [scan] }),
    ]);
    expect(same.id).toBe(file.id);
    const both = await t.files.register({ kind: "scan", copies: [scan, own] });
    expect(both).toMatchObject({ id: file.id, sha256: null });
    expect(both.copies).toMatchObject([
      { ...scan, original: true },
      { ...own, original: false },
    ]);
    expect([...t.archive.calls, ...t.main.calls]).toEqual([]);
    const second = { store: "archive", key: "scan-2" };
    await t.files.register({ kind: "scan", copies: [second] });
    await expect(t.files.register({ kind: "scan", copies: [scan, second] })).rejects.toThrow(
      ConflictError,
    );
  });

  it("deletes an object that is not in the registry, now or later", async () => {
    const t = await setup(database);
    await t.main.storage.put("old/1.pdf", bytes("old"));
    const place = { store: "main", key: "old/1.pdf" };
    t.main.broken.add("delete");
    expect(await t.files.delete(place)).toEqual({ pending: 1 });
    t.main.broken.clear();
    expect(await t.files.delete(place)).toEqual({ pending: 0 });
    expect(t.main.objects.size).toBe(0);
    expect(await t.files.delete(scan)).toEqual({ pending: 0 });
    expect(t.archive.count("delete")).toBe(0);
  });

  it("deletes files and drops disposable copies when their time passes", async () => {
    const t = await setup(database, {
      report: { store: "main", keepDays: 30 },
      scan: { store: "main", keepDays: 30, disposable: true },
    });
    await t.archive.storage.put(scan.key, bytes("scan"));
    const report = await t.files.put({ kind: "report", bytes: bytes("one") });
    const copied = await t.files.copy(scan, { kind: "scan" });
    t.days(29);
    expect(await t.files.run()).toMatchObject({ expired: 0, dropped: 0 });
    t.days(2);
    expect(await t.files.run({ dryRun: true })).toMatchObject({ expired: 1, dropped: 1 });
    t.archive.broken.add("head");
    expect(await t.files.run()).toMatchObject({
      expired: 1,
      dropped: 0,
      failures: [{ operation: "keep", file: copied.id, store: "main" }],
    });
    expect(await t.files.info(report.id)).toBeNull();
    t.archive.broken.clear();
    expect(await t.files.run()).toMatchObject({ dropped: 1, failures: [] });
    expect(t.main.objects.size).toBe(0);
    expect((await t.files.open(copied.id)).store).toBe("archive");
  });

  const checked = { store: "main", disposable: true, checkOriginalDays: 30, deleteMissing: true };

  /** Files copied from `archive`, due for a check. */
  async function withOriginals(count: number, rule: FileRule = checked) {
    const t = await setup(database, { scan: rule }, { minMissing: 3 });
    const ids: string[] = [];
    for (let i = 0; i < count; i += 1) {
      await t.archive.storage.put(`s${String(i)}`, bytes(`scan ${String(i)}`));
      const place = { store: "archive", key: `s${String(i)}` };
      ids.push((await t.files.copy(place, { kind: "scan" })).id);
    }
    t.days(31);
    const since = async (id: string) => (await t.files.info(id))?.copies[0]?.missingSince;
    return { ...t, ids, id: ids[0]!, since };
  }

  it("deletes a file whose original is still missing after the grace period", async () => {
    const t = await withOriginals(4);
    t.archive.objects.delete("s0");
    expect(await t.files.run({ dryRun: true })).toMatchObject({ checked: 4, missing: 0 });
    expect(await t.files.run()).toMatchObject({ checked: 4, missing: 1, gone: 0, failures: [] });
    expect(await t.since(t.id)).toEqual(expect.any(String));
    expect(await text(t.files, t.id)).toBe("scan 0");
    t.days(6);
    expect(await t.files.run()).toMatchObject({ checked: 0, missing: 1, gone: 0 });
    t.days(2);
    expect(await t.files.run()).toMatchObject({ checked: 1, missing: 0, gone: 1, failures: [] });
    expect(await t.files.info(t.id)).toBeNull();
    expect(t.main.objects.size).toBe(3);
  });

  it("removes the mark when the original is back, and only reports without deleteMissing", async () => {
    const t = await withOriginals(4, { ...checked, deleteMissing: false });
    const object = t.archive.objects.get("s0")!;
    t.archive.objects.delete("s0");
    for (let i = 0; i < 3; i += 1) {
      expect(await t.files.run()).toMatchObject({ missing: 1, gone: 0 });
      t.days(8);
    }
    t.archive.objects.set("s0", object);
    expect(await t.files.run()).toMatchObject({ missing: 0, gone: 0 });
    expect(await t.since(t.id)).toBeNull();
  });

  it("marks and deletes nothing when a store answers that nothing exists", async () => {
    // Fewer files than `minMissing`, and more.
    for (const count of [2, 6]) {
      const t = await withOriginals(count);
      t.archive.objects.clear();
      for (let i = 0; i < 4; i += 1) {
        expect(await t.files.run()).toMatchObject({
          missing: 0,
          gone: 0,
          failures: [{ operation: "check", file: null, store: "archive" }],
        });
        t.days(8);
      }
      expect(t.main.objects.size).toBe(count);
    }
  });

  it("compares a few missing originals with others of the store", async () => {
    const t = await withOriginals(8);
    await t.files.run();
    t.days(31);
    for (const key of ["s0", "s1", "s2", "s3"]) t.archive.objects.delete(key);
    // The two files of this page complete their sample with four others.
    const report = await t.files.run({ limit: 2 });
    expect(report).toMatchObject({ checked: 2, missing: 0, failures: [{ file: null }] });
    expect(report.failures[0]?.message).toContain("of 6 originals were not found");
  });

  it("keeps a marked file when the store loses access before the second check", async () => {
    const t = await withOriginals(4);
    t.archive.objects.delete("s0");
    await t.files.run();
    t.archive.objects.clear();
    t.days(8);
    expect(await t.files.run()).toMatchObject({ missing: 1, gone: 0, failures: [{ file: null }] });
    expect(t.main.objects.size).toBe(4);
  });

  it("marks nothing when the store denies access", async () => {
    const t = await withOriginals(2);
    t.archive.broken.add("head");
    const report = await t.files.run();
    expect(report).toMatchObject({ checked: 2, missing: 0, gone: 0 });
    expect(report.failures).toMatchObject(t.ids.map((file) => ({ operation: "check", file })));
  });

  it("moves the files of a store page by page, within the limit of each store", async () => {
    const t = await setup(database);
    for (let i = 0; i < 7; i += 1) {
      await t.files.put({ kind: "report", bytes: bytes(`file ${String(i)}`) });
    }
    const [key] = t.main.objects.keys();
    t.main.objects.delete(key!);
    const totals = { moved: 0, failed: 0, pages: 0 };
    const page = { from: "main", to: "next", kind: "report", limit: 3, concurrency: 10 };
    let cursor: string | null = "";
    while (cursor !== null) {
      const next = cursor === "" ? {} : { cursor };
      const report: MoveAllReport = await t.files.moveAll({ ...page, ...next });
      totals.pages += 1;
      totals.moved += report.moved;
      totals.failed += report.failures.length;
      cursor = report.nextCursor;
    }
    expect(totals).toEqual({ moved: 6, failed: 1, pages: 3 });
    t.days(8);
    expect(await t.files.run({ limit: 4 })).toMatchObject({ deleted: 4, more: true });
    expect(await t.files.run({ limit: 4 })).toMatchObject({ deleted: 2, more: false });

    for (let i = 0; i < 6; i += 1) await t.archive.storage.put(`s${String(i)}`, bytes("x"));
    Object.assign(t.archive.active, { most: 0, ms: 50 });
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        t.files.copy({ store: "archive", key: `s${String(i)}` }, { kind: "scan" }),
      ),
    );
    expect(t.archive.active.most).toBe(2);
  });
});

describe("links", () => {
  it("signs with the first store that can", async () => {
    const t = await setup(memory);
    const { id } = await t.files.put({ kind: "report", bytes: bytes("one") });
    expect(await t.files.link(id)).toBeNull();
    await t.files.move(id, { to: "next" });
    t.main.storage.signedUrl = (key, options) =>
      Promise.resolve(`https://main.test/${key}?for=${String(options?.expiresIn)}`);
    const signed = await t.files.link(id, { expiresIn: 60 });
    expect(signed?.url).toMatch(/^https:\/\/main\.test\/report\/.*for=60$/);
    expect(signed?.expiresAt).toBeInstanceOf(Date);
    const refuse = () => Promise.reject(new Error("no key"));
    t.next.storage.signedUrl = refuse;
    expect((await t.files.link(id))?.url).toContain("main.test");
    t.main.storage.signedUrl = refuse;
    await expect(t.files.link(id)).rejects.toThrow("no key");
  });
});

describe("options", () => {
  it("rejects wrong options", async () => {
    const t = await setup(memory);
    const stores = { main: t.main, archive: { ...t.archive, readOnly: true } };
    const wrong: FilesOptions[] = [
      { stores, rules: { a: { store: "archive" } } },
      { stores, rules: { a: { store: "none" } } },
      { stores, rules: { a: { store: "main", keepDays: 0 } } },
      { stores: { "a:b": t.main }, rules: {} },
      { stores, rules: {}, graceDays: -1 },
    ];
    for (const options of wrong) expect(() => files(options)).toThrow(ConfigError);
    expect(() => getFiles({ config: {} } as never)).toThrow("not installed");
    await expect(t.files.put({ kind: "none", bytes: bytes("one") })).rejects.toThrow(ConfigError);
  });

  it("keeps the collections closed to users", async () => {
    const t = await setup(memory);
    for (const collection of ["files", "file_copies"] as const) {
      await expect(t.qb.find(collection, {}, { user: { id: "ada" } })).rejects.toThrow();
    }
  });
});
