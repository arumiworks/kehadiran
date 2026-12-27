/** Still images made by other agents: check tasks and deliveries, and write prompts. See visuals/README.md. */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const ROOT = "visuals";
const OUT = join(ROOT, "out");
const PUBLIC = join("public", "illustrations");
const MB = 1024 * 1024;
const IMAGE = ["image.png", "image.webp", "image.jpg"] as const;

const text = z.string().trim().min(1);
const TaskSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  kind: z.literal("image"),
  slot: z.enum(["empty", "scan", "login", "layer"]),
  surface: text,
  priority: z.number().int().min(1).max(3),
  size: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  install: z.boolean(),
  scene: text,
  show: z.array(text).min(1),
  avoid: z.array(text).min(1),
  alt: text.max(140),
});
export type Task = z.infer<typeof TaskSchema>;

const NotesSchema = z.strictObject({
  tool: text,
  made: text,
  licence: z.enum(["MIT", "CC0-1.0"]),
  checked: z.array(text).min(1),
  prompt: text.optional(),
  sources: z.array(z.url()).optional(),
});

const StyleSchema = z.object({
  common: text,
  palette: text,
  never: z.array(text),
  kinds: z.record(z.string(), text),
});

const ProvenanceSchema = z.object({
  id: text,
  prompt: text,
  tool: text,
  date: text,
  aspectRatio: text,
  surfaces: z.array(text).min(1),
});

const json = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
const style = () => StyleSchema.parse(json(join(ROOT, "style.json")));

export const mainFile = (task: Task) =>
  IMAGE.map((file) => join(OUT, task.id, file)).find((file) => existsSync(file));

function ratioOf(task: Task) {
  const [width, height] = task.size;
  const divisor = gcd(width, height);
  return `${width / divisor}:${height / divisor}`;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

export function readTasks() {
  const errors: string[] = [];
  const tasks: Task[] = [];
  const seen = new Set<string>();

  for (const file of readdirSync(join(ROOT, "tasks"))
    .filter((name) => name.endsWith(".json"))
    .sort()) {
    const at = `visuals/tasks/${file}`;
    let parsed: unknown;
    try {
      parsed = json(join(ROOT, "tasks", file));
    } catch {
      errors.push(`${at}: is not valid JSON`);
      continue;
    }
    const result = TaskSchema.safeParse(parsed);
    if (!result.success) {
      errors.push(
        ...result.error.issues.map((issue) => `${at}: ${issue.path.join(".")} ${issue.message}`),
      );
      continue;
    }
    const task = result.data;
    tasks.push(task);
    if (`${task.id}.json` !== file) errors.push(`${at}: id must equal the file name`);
    if (seen.has(task.id)) errors.push(`${at}: another task already uses this id`);
    seen.add(task.id);
  }

  return { tasks, errors };
}

function pngSize(buffer: Buffer) {
  if (buffer.length < 24 || buffer.toString("latin1", 1, 4) !== "PNG") return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), format: "png" };
}

function jpegSize(buffer: Buffer) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) return null;
    const marker = buffer[offset + 1];
    if (marker === undefined) return null;
    const length = buffer.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return {
        height: buffer.readUInt16BE(offset + 5),
        width: buffer.readUInt16BE(offset + 7),
        format: "jpg",
      };
    }
    offset += 2 + length;
  }
  return null;
}

function webpSize(buffer: Buffer) {
  if (
    buffer.length < 30 ||
    buffer.toString("latin1", 0, 4) !== "RIFF" ||
    buffer.toString("latin1", 8, 12) !== "WEBP"
  ) {
    return null;
  }
  const chunk = buffer.toString("latin1", 12, 16);
  if (chunk === "VP8X") {
    const width = 1 + buffer.readUIntLE(24, 3);
    const height = 1 + buffer.readUIntLE(27, 3);
    return { width, height, format: "webp" };
  }
  if (chunk === "VP8 " && buffer.length >= 30) {
    return {
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
      format: "webp",
    };
  }
  if (chunk === "VP8L" && buffer.length >= 25) {
    const bits = buffer.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1, format: "webp" };
  }
  return null;
}

function imageSize(path: string) {
  const buffer = readFileSync(path);
  return pngSize(buffer) ?? jpegSize(buffer) ?? webpSize(buffer);
}

function checkPicture(path: string, task: Task, say: (message: string) => void) {
  const size = imageSize(path);
  if (!size) {
    say(`${path} is not a PNG, JPEG, or WebP image`);
    return;
  }
  const [width, height] = task.size;
  if (Math.abs(size.width / size.height - width / height) > 0.03) {
    say(
      `picture is ${size.width} by ${size.height}, the task asks for the shape of ${width} by ${height}`,
    );
  }
  if (size.width < width * 0.66) {
    say(`picture is only ${size.width} pixels wide, the task asks for ${width}`);
  }
}

export function checkDeliveries(tasks: Task[]) {
  const errors: string[] = [];
  const byId = new Map(tasks.map((task) => [task.id, task]));

  if (!existsSync(OUT)) {
    errors.push("visuals/out: folder is missing");
    return errors;
  }

  for (const entry of readdirSync(OUT, { withFileTypes: true })) {
    if (entry.name === ".gitkeep") continue;
    const at = `visuals/out/${entry.name}`;
    if (!entry.isDirectory()) {
      errors.push(`${at}: only task folders belong here`);
      continue;
    }
    const task = byId.get(entry.name);
    if (!task) {
      errors.push(`${at}: no task has this id`);
      continue;
    }
    const file = mainFile(task);
    const say = (message: string) => errors.push(`${at}: ${message}`);
    if (!file) {
      say(`expected ${IMAGE.join(" or ")}`);
      continue;
    }
    const allowed = new Set([file, join(OUT, task.id, "notes.json")]);
    for (const name of readdirSync(join(OUT, task.id))) {
      if (!allowed.has(join(OUT, task.id, name))) say(`${name} does not belong here`);
    }
    const megabytes = statSync(file).size / MB;
    if (megabytes > 8) say(`${megabytes.toFixed(1)} MB is over the limit of 8 MB`);
    if (!existsSync(join(OUT, task.id, "notes.json"))) say("notes.json is missing");
    else {
      try {
        const notes = NotesSchema.safeParse(json(join(OUT, task.id, "notes.json")));
        if (!notes.success) {
          for (const issue of notes.error.issues)
            say(`notes.json ${issue.path.join(".")} ${issue.message}`);
        }
      } catch {
        say("notes.json is not valid JSON");
      }
    }
    checkPicture(file, task, say);
  }

  return errors;
}

export function checkInstalled(tasks: Task[]) {
  const errors: string[] = [];
  const byId = new Map(tasks.map((task) => [task.id, task]));

  for (const task of tasks) {
    // An open task has nothing to install yet. INDEX.md lists it as open.
    if (!task.install || !mainFile(task)) continue;
    const png = join(PUBLIC, `${task.id}.png`);
    const provenance = join(PUBLIC, `${task.id}.json`);
    if (!existsSync(png)) errors.push(`${png}: installed illustration is missing`);
    else checkPicture(png, task, (message) => errors.push(`${png}: ${message}`));
    if (!existsSync(provenance)) errors.push(`${provenance}: provenance is missing`);
    else {
      try {
        const record = ProvenanceSchema.safeParse(json(provenance));
        if (!record.success) {
          for (const issue of record.error.issues) {
            errors.push(`${provenance}: ${issue.path.join(".")} ${issue.message}`);
          }
        } else if (record.data.id !== task.id) {
          errors.push(`${provenance}: id must equal ${task.id}`);
        }
      } catch {
        errors.push(`${provenance}: is not valid JSON`);
      }
    }
  }

  if (!existsSync(PUBLIC)) return errors;
  for (const name of readdirSync(PUBLIC)) {
    if (name === "README.md") continue;
    const id = name.replace(/\.(png|json)$/, "");
    if (!name.endsWith(".png") && !name.endsWith(".json")) {
      errors.push(`public/illustrations/${name}: unexpected file`);
      continue;
    }
    const task = byId.get(id);
    if (!task) errors.push(`public/illustrations/${name}: no task has this id`);
    else if (!task.install)
      errors.push(`public/illustrations/${name}: this task is not marked for install`);
  }

  return errors;
}

export function promptOf(task: Task) {
  const current = style();
  const list = (items: string[]) => items.map((item) => `- ${item}`).join("\n");
  return [
    `SCENE\n${task.scene}`,
    `MUST BE TRUE\n${list(task.show)}`,
    `LOOK\n${current.common}\n${current.palette}`,
    `AVOID\n${list([...task.avoid, ...current.never])}`,
    `OUTPUT\n${current.kinds.image}\nSize ${task.size[0]} by ${task.size[1]} pixels, ratio ${ratioOf(task)}. Files: image.png (WebP and JPG are fine too), and notes.json.`,
    `ALT\n${task.alt}`,
  ].join("\n\n");
}

function markdownTable(headers: string[], rows: string[][]) {
  const widths = headers.map((header, index) =>
    Math.max(header.length, 3, ...rows.map((row) => row[index]?.length ?? 0)),
  );
  const line = (cells: string[]) =>
    `| ${cells.map((cell, index) => cell.padEnd(widths[index] ?? cell.length)).join(" | ")} |`;
  const separator = `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`;
  return [line(headers), separator, ...rows.map(line)].join("\n");
}

export function indexOf(tasks: Task[]) {
  const sorted = [...tasks].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  const done = sorted.filter((task) => mainFile(task)).length;
  const table = markdownTable(
    ["Task", "Kind", "Used in", "Priority", "Status"],
    sorted.map((task) => [
      `[${task.id}](#${task.id})`,
      task.kind,
      task.surface,
      String(task.priority),
      mainFile(task) ? "delivered" : "open",
    ]),
  );
  const blocks = sorted
    .map(
      (task) =>
        `## ${task.id}\n\nDeliver to \`visuals/out/${task.id}/\`.\n\n\`\`\`text\n${promptOf(task)}\n\`\`\``,
    )
    .join("\n\n");
  return `# Visual tasks\n\nGenerated by \`pnpm visuals:index\`. Do not edit. ${done} of ${tasks.length} delivered. Read \`MASTER.md\` first. Every block below is a complete prompt.\n\n${table}\n\n${blocks}\n`;
}

export function checkIndex(tasks: Task[]) {
  const path = join(ROOT, "INDEX.md");
  if (!existsSync(path)) return ["visuals/INDEX.md: missing. Run pnpm visuals:index"];
  const current = readFileSync(path, "utf8");
  const expected = indexOf(tasks);
  return current === expected ? [] : ["visuals/INDEX.md: is stale. Run pnpm visuals:index"];
}
