const cron = require('node-cron');
const db = require('../config/db');

/**
 * Scheduled cron job to auto-activate upcoming elections when voting_start arrives
 * and auto-close active/upcoming elections whose voting_end time has passed.
 */
const initAutoCloseElectionsJob = () => {
  cron.schedule('* * * * *', async () => {
    try {
      const now = new Date().toISOString();

      // 1. Activate upcoming elections whose voting window has started
      const activateResult = await db.query(
        `UPDATE elections
         SET status = 'active', updated_at = NOW()
         WHERE status = 'upcoming'
           AND voting_start IS NOT NULL
           AND voting_end IS NOT NULL
           AND voting_start <= $1
           AND voting_end > $1
         RETURNING id, title`,
        [now]
      );
      const activatedCount = activateResult.rowCount ?? activateResult.rows?.length ?? 0;
      if (activatedCount > 0) {
        (activateResult.rows || []).forEach((election) => {
          console.log(`[CRON] Auto-activated election ID ${election.id}: "${election.title}"`);
        });
      }

      // 2. Close active (or missed upcoming) elections whose voting_end has passed
      const closeResult = await db.query(
        `UPDATE elections
         SET status = 'closed', updated_at = NOW()
         WHERE (status = 'active' OR status = 'upcoming')
           AND voting_end IS NOT NULL
           AND voting_end <= $1
         RETURNING id, title`,
        [now]
      );
      const closedCount = closeResult.rowCount ?? closeResult.rows?.length ?? 0;
      if (closedCount > 0) {
        (closeResult.rows || []).forEach((election) => {
          console.log(`[CRON] Auto-closed election ID ${election.id}: "${election.title}"`);
        });
      }
    } catch (error) {
      console.error('[CRON] Error updating election statuses:', error);
    }
  });

  console.log('[CRON] Auto-activate & auto-close elections job initialized.');
};

module.exports = initAutoCloseElectionsJob;
