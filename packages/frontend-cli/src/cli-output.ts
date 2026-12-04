export type CliOutput = {
  line(text: string): void;
  lines(texts: readonly string[]): void;
  raw(text: string): void;
  json(value: unknown): void;
};

import { AppError } from "@rubydogjp/openkk-driver";

export class CliUsageError extends Error {}

export class CliRefusal extends AppError {
  readonly detailLines: readonly string[];

  constructor(messageForUser: string, detailLines: readonly string[]) {
    super({
      messageForDeveloper: "cli: the command was refused in the current state",
      messageForUser,
      originalMessage: null,
      statusCode: null,
      code: null,
    });
    this.detailLines = detailLines;
  }
}

export function cliRefusal(messageForUser: string): CliRefusal {
  return new CliRefusal(messageForUser, []);
}

const TERMINAL_CONTROL_CHARACTERS =
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

function printableTerminalText(text: string): string {
  return text.replace(
    TERMINAL_CONTROL_CHARACTERS,
    (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

const LINE_BREAK = /\n/g;
const CRLF = /\r\n/g;

export function printableTerminalLine(text: string): string {
  return printableTerminalText(text).replace(LINE_BREAK, "\\u000a");
}

export function createCliOutput(
  write: (text: string) => void,
  writesToTerminal: boolean,
): CliOutput {
  const line = (text: string) => write(`${printableTerminalLine(text)}\n`);
  return {
    line,
    lines: (texts) => {
      for (const text of texts) line(text);
    },
    raw: (text) =>
      write(
        writesToTerminal
          ? printableTerminalText(text.replace(CRLF, "\n"))
          : text,
      ),
    json: (value) => write(`${JSON.stringify(value, null, 2)}\n`),
  };
}
