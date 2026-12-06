import type { NoteFacts } from "../../src/domain/note";

export function facts(over: Partial<NoteFacts> = {}): NoteFacts {
  return {
    authorName: "Bruno Lima",
    subjectName: "Ana Kim",
    eventTitle: "HackAI Toronto",
    city: "Toronto",
    date: "6 December 2026",
    noteRaw: "Ana showed me how she edits her cooking videos",
    link: "https://thomas.example.dev/r/abc123",
    ...over,
  };
}
