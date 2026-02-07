/**
 * YAML file helpers (single-document and stable stringify).
 *
 * Many store files in this repo are “single YAML document per file”.
 * `readYamlDocumentFile()` enforces that contract to prevent accidental
 * multi-doc files from silently changing meaning.
 *
 * `stringifyYaml()` uses a large line width to keep YAML readable and reduce
 * unexpected wrapping diffs.
 */
import fs from 'node:fs/promises';
import YAML from 'yaml';

export async function readYamlDocumentFile(filePath: string): Promise<unknown> {
  const raw = await fs.readFile(filePath, 'utf8');
  const docs = YAML.parseAllDocuments(raw);
  const values: unknown[] = docs
    .map((doc) => doc.toJS() as unknown)
    .filter((v) => v !== null && v !== undefined);

  if (values.length !== 1) {
    throw new Error(`Expected exactly 1 YAML document in ${filePath}, found ${values.length}.`);
  }
  return values[0];
}

export function stringifyYaml(value: unknown): string {
  return YAML.stringify(value, { lineWidth: 1000 }).trimEnd();
}
