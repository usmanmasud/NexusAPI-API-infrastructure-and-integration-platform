import { all, run } from '../db.ts';
import { logger } from '../lib/logger.ts';
import { getPlan } from '../lib/plans.ts';

/** Enforce data retention per plan and clean up expired records. */
export function runMaintenance(now = Date.now()) {
  const day = 86_400_000;
  for (const org of all<{ id: string; plan: string }>('SELECT id, plan FROM orgs')) {
    const cutoff = now - getPlan(org.plan).limits.logRetentionDays * day;
    run('DELETE FROM request_logs WHERE org_id = ? AND created_at < ?', org.id, cutoff);
    run('DELETE FROM messages WHERE org_id = ? AND created_at < ?', org.id, cutoff);
    run('DELETE FROM monitor_checks WHERE org_id = ? AND created_at < ?', org.id, cutoff);
  }
  run('DELETE FROM sessions WHERE expires_at < ?', now);
  run('DELETE FROM invites WHERE expires_at < ? AND accepted_at IS NULL', now - 7 * day);
}

export function startMaintenanceWorker() {
  const tick = () => {
    try {
      runMaintenance();
    } catch (err) {
      logger.error('maintenance failed', { err: String(err) });
    }
  };
  setTimeout(tick, 10_000).unref();
  setInterval(tick, 3_600_000).unref();
}
