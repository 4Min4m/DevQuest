/** AWS Management Console sessions: who is signed in, as which role, in which region (plain data on the account). */
import type { AwsState } from '../types';

/** The password of the lab user every fresh account gets (shown on the sign-in page, like a lab panel). */
export const LAB_PASSWORD = 'Opsipelago-Lab-2026';
/** IAM user console sessions last 12 hours. */
export const SESSION_MS = 12 * 3600_000;
export const COOKIE = 'aws-console-session';

export interface ConsoleSession {
  id: string;
  user: string;
  /** After Switch role: the role and the name shown in the navigation bar. */
  role?: { name: string; session: string; display: string; color?: string };
  region: string;
  created: number;
  expires: number;
  /** Services visited, newest first (Console Home "Recently visited"). */
  recent: string[];
  /** The password must be changed before anything else (login profile with reset required). */
  mustChange?: boolean;
}

export interface ConsoleState {
  sessions: Record<string, ConsoleSession>;
  /** Sign-in details the lab gives the learner (shown on the sign-in page). */
  lab?: { user: string; password: string };
  /** Roles switched to before (the account menu's "Role history"). */
  roleHistory?: { account: string; role: string; display: string; color?: string }[];
  seq?: number;
}

export const consoleOf = (aws: AwsState): ConsoleState => (aws.console ??= { sessions: {} });
