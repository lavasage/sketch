import type { ConnectionStatus } from "../connection-diagnosis";
export type Connection = ConnectionStatus;
export type PairCode = { code: string; expiresAt: string; rotated?: boolean };
