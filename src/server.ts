import { createServer } from "node:http";
import { handle } from "./api/router.ts";

const PORT = Number(process.env.PORT ?? 8787);

createServer((req, res) => void handle(req, res)).listen(PORT, () => console.log(`Rino API on http://localhost:${PORT}`));
