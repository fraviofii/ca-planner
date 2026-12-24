import { createHash, randomBytes } from "node:crypto";

/** 256 bits ao acaso, em texto que cabe num link ou num cookie. */
export const newToken = () => randomBytes(32).toString("base64url");

/** O que fica no banco. Com tanta entropia, um hash simples basta. */
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
