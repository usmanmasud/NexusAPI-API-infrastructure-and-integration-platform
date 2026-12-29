import { all, run, withClusterLock } from '../db.ts';
import { logger } from '../lib/logger.ts';
import { getPlan } from '../lib/plans.ts';

/** Enforce data retention per plan and clean up expired records. */
export async function runMaintenance(now = Date.now()) {
  const day = 86_400_000;
  for (const org of await all<{ id: string; plan: string }>('SELECT id, plan FROM orgs')) {
    const cutoff = now - getPlan(org.plan).limits.logRetentionDays * day;
    await run('DELETE FROM request_logs WHERE org_id = ? AND created_at < ?', org.id, cutoff);
    await run('DELETE FROM messages WHERE org_id = ? AND created_at < ?', org.id, cutoff);
    await run('DELETE FROM monitor_checks WHERE org_id = ? AND created_at < ?', org.id, cutoff);
  }
  await run('DELETE FROM sessions WHERE expires_at < ?', now);
  await run('DELETE FROM invites WHERE expires_at < ? AND accepted_at IS NULL', now - 7 * day);
}

export function startMaintenanceWorker() {
  const tick = async () => {
    try {
      // Only one instance in the cluster runs maintenance at a time.
      await withClusterLock('nexus:maintenance', () => runMaintenance());
    } catch (err) {
      logger.error('maintenance failed', { err: String(err) });
    }
  };
  timers.push(setTimeout(tick, 10_000), setInterval(tick, 3_600_000));
  timers.forEach((t) => t.unref());
}

const timers: NodeJS.Timeout[] = [];
export function stopMaintenanceWorker() {
  timers.splice(0).forEach((t) => clearTimeout(t));
}
