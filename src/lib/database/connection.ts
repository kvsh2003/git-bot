import mongoose from "mongoose";
import { getEnv } from "@/config/env";
import { logger } from "@/lib/logger";

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}

declare global {
  var __kaishiMongooseCache: MongooseCache | undefined;
}

const cached: MongooseCache = globalThis.__kaishiMongooseCache ?? {
  conn: null,
  promise: null,
};

if (!globalThis.__kaishiMongooseCache) {
  globalThis.__kaishiMongooseCache = cached;
}

export async function connectDatabase(): Promise<typeof mongoose> {
  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  if (!cached.promise) {
    const env = getEnv();
    const opts: mongoose.ConnectOptions = {
      bufferCommands: false,
      maxPoolSize: 20,
      minPoolSize: 2,
      serverSelectionTimeoutMS: 8000,
      socketTimeoutMS: 45000,
    };

    cached.promise = mongoose
      .connect(env.MONGODB_URI, opts)
      .then((m) => {
        logger.info("Connected to MongoDB");
        return m;
      })
      .catch((err) => {
        cached.promise = null;
        logger.error({ err: err instanceof Error ? err.message : String(err) }, "MongoDB connection failed");
        throw err;
      });
  }

  cached.conn = await cached.promise;
  return cached.conn;
}

export async function disconnectDatabase(): Promise<void> {
  if (cached.conn) {
    await mongoose.disconnect();
    cached.conn = null;
    cached.promise = null;
    logger.info("Disconnected from MongoDB");
  }
}

export async function checkDatabaseHealth(): Promise<{
  connected: boolean;
  latencyMs?: number;
  error?: string;
}> {
  const start = Date.now();
  try {
    await connectDatabase();
    if (!mongoose.connection.db) {
      return { connected: false, error: "Database handle unavailable" };
    }
    await mongoose.connection.db.admin().ping();
    return {
      connected: true,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    return {
      connected: false,
      error: err instanceof Error ? err.message : "Database health check failed",
    };
  }
}

