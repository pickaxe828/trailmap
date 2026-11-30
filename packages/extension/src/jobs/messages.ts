import { z } from 'zod';
import { MODEL_JOB_KINDS } from './types';

export const RETRY_MODEL_JOBS = 'trailmap.retryModelJobs';
export const RetryModelJobsRequest = z.object({ type: z.literal(RETRY_MODEL_JOBS), kind: z.enum(MODEL_JOB_KINDS) });
export type RetryModelJobsRequest = z.infer<typeof RetryModelJobsRequest>;
export type RetryModelJobsReply = { queued: number };
