// Usage: npm run hash-password
// Prompts for the studio password (not echoed to shell history) and prints
// the value to paste into the ADMIN_PASSWORD_HASH environment variable.
import { createInterface } from "node:readline";
import { hashPassword } from "../lib/auth.mjs";

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
rl.stdoutMuted = true;
rl._writeToOutput = function (s) { if (!rl.stdoutMuted) rl.output.write(s); };
process.stdout.write("Studio password (12+ characters): ");
rl.question("", (pw) => {
  rl.close();
  process.stdout.write("\n");
  try {
    console.log("\nADMIN_PASSWORD_HASH=" + hashPassword(pw.trim()));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
});
