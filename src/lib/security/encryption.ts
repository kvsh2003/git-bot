import crypto from "crypto";
import { getEnv } from "@/config/env";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const KEY_VERSION = "v1";

export interface EncryptionKeyInspection {
  configured: boolean;
  valid: boolean;
  encoding: "hex" | "base64" | "utf8" | "none";
  charLength: number;
  decodedByteLength: number;
  roundTripPassed: boolean;
  warning?: string;
  error?: string;
}

function decodeMasterKeyMaterial(rawMasterKey: string): {
  key: Buffer;
  encoding: "hex" | "base64" | "utf8";
  decodedByteLength: number;
} {
  const trimmed = rawMasterKey.trim();
  if (/^[0-9a-fA-F]+$/.test(trimmed) && trimmed.length >= 64 && trimmed.length % 2 === 0) {
    const buf = Buffer.from(trimmed, "hex");
    return {
      key: buf.length === 32 ? buf : crypto.createHash("sha256").update(buf).digest(),
      encoding: "hex",
      decodedByteLength: buf.length,
    };
  }
  if (/^[A-Za-z0-9+/=]+$/.test(trimmed) && trimmed.length >= 43) {
    const buf = Buffer.from(trimmed, "base64");
    if (buf.length >= 32) {
      return {
        key: buf.length === 32 ? buf : crypto.createHash("sha256").update(buf).digest(),
        encoding: "base64",
        decodedByteLength: buf.length,
      };
    }
  }
  const utf8Buf = Buffer.from(trimmed, "utf8");
  return {
    key: crypto.createHash("sha256").update(utf8Buf).digest(),
    encoding: "utf8",
    decodedByteLength: utf8Buf.length,
  };
}

function deriveMasterKey(rawMasterKey: string): Buffer {
  if (!rawMasterKey || rawMasterKey.trim().length < 32) {
    throw new Error(
      "ENCRYPTION_MASTER_KEY must be configured with at least 32 characters (256 bits)"
    );
  }
  return decodeMasterKeyMaterial(rawMasterKey).key;
}

export function encryptSecret(plaintext: string, masterKeyOverride?: string): string {
  const masterKey = masterKeyOverride ?? getEnv().ENCRYPTION_MASTER_KEY;
  const key = deriveMasterKey(masterKey);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [
    KEY_VERSION,
    iv.toString("base64"),
    authTag.toString("base64"),
    encrypted.toString("base64"),
  ].join(":");
}

export function decryptSecret(payload: string, masterKeyOverride?: string): string {
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== KEY_VERSION) {
    throw new Error("Unsupported encrypted payload format or key version");
  }

  const masterKey = masterKeyOverride ?? getEnv().ENCRYPTION_MASTER_KEY;
  const key = deriveMasterKey(masterKey);
  const iv = Buffer.from(parts[1], "base64");
  const authTag = Buffer.from(parts[2], "base64");
  const ciphertext = Buffer.from(parts[3], "base64");

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function inspectEncryptionMasterKey(
  masterKeyOverride?: string
): EncryptionKeyInspection {
  const raw = (masterKeyOverride ?? getEnv().ENCRYPTION_MASTER_KEY).trim();
  if (!raw) {
    return {
      configured: false,
      valid: false,
      encoding: "none",
      charLength: 0,
      decodedByteLength: 0,
      roundTripPassed: false,
      error: "ENCRYPTION_MASTER_KEY is not set",
    };
  }

  const decoded = decodeMasterKeyMaterial(raw);
  if (decoded.decodedByteLength < 32) {
    return {
      configured: true,
      valid: false,
      encoding: decoded.encoding,
      charLength: raw.length,
      decodedByteLength: decoded.decodedByteLength,
      roundTripPassed: false,
      error: `Master key decodes to only ${decoded.decodedByteLength} bytes (minimum 32 bytes / 256 bits required)`,
    };
  }

  try {
    const sample = `kaishi-health-${Date.now()}`;
    const cipher = encryptSecret(sample, raw);
    const plain = decryptSecret(cipher, raw);
    const roundTripPassed = plain === sample && cipher.startsWith(`${KEY_VERSION}:`);
    return {
      configured: true,
      valid: roundTripPassed,
      encoding: decoded.encoding,
      charLength: raw.length,
      decodedByteLength: decoded.decodedByteLength,
      roundTripPassed,
      warning:
        decoded.encoding === "utf8"
          ? "Key is valid (>=32 bytes) but hex (64 chars) or base64 (44 chars) random key material is recommended."
          : undefined,
    };
  } catch (err) {
    return {
      configured: true,
      valid: false,
      encoding: decoded.encoding,
      charLength: raw.length,
      decodedByteLength: decoded.decodedByteLength,
      roundTripPassed: false,
      error: err instanceof Error ? err.message : "AES-256-GCM round-trip verification failed",
    };
  }
}
