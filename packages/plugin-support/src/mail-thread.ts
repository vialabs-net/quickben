/** The thread that reads one email for `mail-reader.ts`. */
import { parentPort } from "node:worker_threads";

import { readMail } from "./mail";

parentPort?.once("message", ([email, domain]: Parameters<typeof readMail>) => {
  void readMail(email, domain).then((mail) => {
    const memory = mail.files.map(({ bytes }) => bytes.buffer);
    parentPort?.postMessage(mail, memory);
  });
});
parentPort?.postMessage("ready");
