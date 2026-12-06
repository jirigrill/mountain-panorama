import { readFile, writeFile } from "node:fs/promises";
import type { WebcamCatalogStore, WebcamEntry } from "../contracts.js";

export class JsonWebcamCatalogStore implements WebcamCatalogStore {
  constructor(private readonly filePath: string) {}

  async load(): Promise<WebcamEntry[]> {
    const raw = await readFile(this.filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw new Error(`Invalid webcam catalog format in ${this.filePath}`);
    }
    return parsed as WebcamEntry[];
  }

  async save(entries: WebcamEntry[]): Promise<void> {
    const json = JSON.stringify(entries, null, 2) + "\n";
    await writeFile(this.filePath, json, "utf8");
  }
}
