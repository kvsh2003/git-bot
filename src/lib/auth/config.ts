import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { connectDatabase } from "@/lib/database/connection";
import { UserModel } from "@/models/User";
import { ensureEnvBootstrappedSuperAdmin } from "@/modules/auth/setup.service";
import { logger } from "@/lib/logger";
import type { UserRole } from "@/constants";

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: {
    strategy: "jwt",
    maxAge: 12 * 60 * 60, // 12 hours
  },
  pages: {
    signIn: "/login",
    error: "/login",
  },
  providers: [
    Credentials({
      name: "Administrator Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(rawCredentials) {
        const parsed = credentialsSchema.safeParse(rawCredentials);
        if (!parsed.success) return null;

        await connectDatabase();
        await ensureEnvBootstrappedSuperAdmin().catch(() => {});
        const user = await UserModel.findOne({
          email: parsed.data.email.toLowerCase(),
        }).select("+passwordHash");

        if (!user || !user.passwordHash || user.status !== "ACTIVE") {
          return null;
        }

        const valid = await bcrypt.compare(parsed.data.password, user.passwordHash);
        if (!valid) return null;

        await UserModel.updateOne(
          { _id: user._id },
          { $set: { lastLoginAt: new Date() } }
        );

        return {
          id: user._id.toString(),
          email: user.email,
          name: user.name,
          image: user.image,
          role: user.role,
          organizationIds: user.organizationIds.map((id) => id.toString()),
          githubUserId: user.githubUserId,
          githubUsername: user.githubUsername,
          status: user.status,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        const u = user as unknown as {
          id: string;
          role: UserRole;
          organizationIds: string[];
          githubUserId?: string;
          githubUsername?: string;
          status: "ACTIVE" | "INVITED" | "SUSPENDED";
        };
        token.userId = u.id;
        token.role = u.role;
        token.organizationIds = u.organizationIds;
        token.githubUserId = u.githubUserId;
        token.githubUsername = u.githubUsername;
        token.status = u.status;
        return token;
      }

      if (!token.userId && token.email) {
        try {
          await connectDatabase();
          const dbUser = await UserModel.findOne({
            email: token.email.toLowerCase(),
          }).lean();
          if (dbUser) {
            token.userId = dbUser._id.toString();
            token.email = dbUser.email;
            token.name = dbUser.name;
            token.role = dbUser.role;
            token.organizationIds = dbUser.organizationIds.map((id) => id.toString());
            token.githubUserId = dbUser.githubUserId;
            token.githubUsername = dbUser.githubUsername;
            token.status = dbUser.status;
          }
        } catch (err) {
          logger.error(
            { err: err instanceof Error ? err.message : String(err) },
            "Failed to hydrate JWT session from MongoDB"
          );
        }
      }

      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        if (token.email) session.user.email = token.email as string;
        if (token.name) session.user.name = token.name as string;
        (session.user as unknown as Record<string, unknown>).id = token.userId as string;
        (session.user as unknown as Record<string, unknown>).role =
          (token.role as UserRole) || "VIEWER";
        (session.user as unknown as Record<string, unknown>).organizationIds =
          (token.organizationIds as string[]) || [];
        (session.user as unknown as Record<string, unknown>).githubUserId =
          token.githubUserId as string | undefined;
        (session.user as unknown as Record<string, unknown>).githubUsername =
          token.githubUsername as string | undefined;
        (session.user as unknown as Record<string, unknown>).status =
          (token.status as "ACTIVE" | "INVITED" | "SUSPENDED") || "ACTIVE";
      }
      return session;
    },
  },
});
