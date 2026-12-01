import mongoose, { Schema, type Document, type Model } from "mongoose";
import { USER_ROLES, type UserRole } from "@/constants";

export interface IUser extends Document {
  email: string;
  name: string;
  image?: string;
  passwordHash?: string;
  githubUserId?: string;
  githubUsername?: string;
  role: UserRole;
  permissions: string[];
  organizationIds: mongoose.Types.ObjectId[];
  status: "ACTIVE" | "INVITED" | "SUSPENDED";
  invitedBy?: mongoose.Types.ObjectId;
  lastLoginAt?: Date;
  preferredTimezone: string;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    image: { type: String },
    passwordHash: { type: String, select: false },
    githubUserId: { type: String, sparse: true, unique: true },
    githubUsername: { type: String, trim: true },
    role: { type: String, enum: USER_ROLES, default: "VIEWER", required: true },
    permissions: { type: [String], default: [] },
    organizationIds: [{ type: Schema.Types.ObjectId, ref: "Organization" }],
    status: {
      type: String,
      enum: ["ACTIVE", "INVITED", "SUSPENDED"],
      default: "INVITED",
      required: true,
    },
    invitedBy: { type: Schema.Types.ObjectId, ref: "User" },
    lastLoginAt: { type: Date },
    preferredTimezone: { type: String, default: "Asia/Tokyo" },
  },
  { timestamps: true, collection: "users" }
);

UserSchema.index({ role: 1, status: 1 });
UserSchema.index({ organizationIds: 1 });

export const UserModel: Model<IUser> =
  mongoose.models.User || mongoose.model<IUser>("User", UserSchema);

