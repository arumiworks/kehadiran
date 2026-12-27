/** pnpm visuals | visuals:index | visuals:prompt <id> */
import { writeFileSync } from "node:fs";
import {
  checkDeliveries,
  checkIndex,
  checkInstalled,
  indexOf,
  mainFile,
  promptOf,
  readTasks,
} from "./visuals.ts";

const { tasks, errors } = readTasks();
const command = process.argv[2];
const all = [...errors, ...checkDeliveries(tasks), ...checkInstalled(tasks)];

if (command === "index") {
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  writeFileSync("visuals/INDEX.md", indexOf(tasks));
  const remaining = [...checkDeliveries(tasks), ...checkInstalled(tasks)];
  if (remaining.length) {
    console.error(remaining.join("\n"));
    process.exit(1);
  }
  console.log(`Wrote visuals/INDEX.md for ${tasks.length} tasks`);
} else if (command === "prompt") {
  const id = process.argv[3];
  const task = tasks.find((item) => item.id === id);
  if (!task) {
    console.error(id ? `No task ${id}` : "Pass a task id");
    process.exit(1);
  }
  console.log(promptOf(task));
} else {
  const stale = checkIndex(tasks);
  const failures = [...all, ...stale];
  if (failures.length) {
    console.error(failures.join("\n"));
    process.exit(1);
  }
  console.log(
    `${tasks.length} tasks, ${tasks.filter((task) => mainFile(task)).length} delivered, all valid`,
  );
}
