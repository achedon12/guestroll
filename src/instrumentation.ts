export async function register() {
  // Runs once at server start: opens the database (applying migrations),
  // prints the generated admin password on first boot, starts the scheduler.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // An invalid setting must stop the process, not leave a server answering
    // 500 on every route (health check included). First, before anything else
    // reads the configuration.
    try {
      await import("@/lib/config");
    } catch (error) {
      console.error(`[config] ${(error as Error).message}`);
      process.exit(1);
    }
    // Before the bucket check below: it is the first outgoing connection.
    const { raiseConnectAttemptTimeout } = await import("@/lib/network");
    raiseConnectAttemptTimeout();
    // Node cuts a request still arriving after 5 minutes: a long video upload would restart for ever.
    const { raiseRequestTimeoutOfServers } = await import("@/lib/httpServer");
    raiseRequestTimeoutOfServers();
    const { bootstrapAdmin } = await import("@/lib/auth/admin");
    bootstrapAdmin();
    const { recordStartup } = await import("@/lib/updates");
    const update = recordStartup();
    if (update) console.log(`[updates] ${update.from} → ${update.to}, migrations applied: ${update.migrations.join(", ") || "none"}`);
    // On by default: say so in the log, with how to turn it off. Silent in a demo, which never sends.
    const { announceStats } = await import("@/lib/anonymousStats/server");
    announceStats();
    const { storage } = await import("@/lib/storage");
    const { checkBucket } = await import("@/lib/storage/s3");
    const driver = storage();
    if (driver.name === "s3") {
      // A wrong key or bucket would otherwise only show up on the first guest's upload.
      await checkBucket(driver).then(
        () => console.log("[storage] S3 bucket reachable"),
        (error: Error) => console.error(`[storage] S3 bucket NOT usable: ${error.message}. Uploads will fail until this is fixed.`),
      );
    }
    const { config } = await import("@/lib/config");
    if (!config.publicUrl && process.env.NODE_ENV === "production") {
      // Not fatal, so older installs keep starting: links in emails fall back to the address an admin last used.
      console.warn(
        "[config] PUBLIC_URL is not set. Links sent by email (invitations, gallery links) use the address an admin last signed in from. Set PUBLIC_URL to this instance's public address, e.g. PUBLIC_URL=https://photos.example.com",
      );
    }
    if (config.demo.enabled) {
      const { startDemo } = await import("@/lib/demo/schedule");
      await startDemo();
    } else {
      const { startBackupSchedule } = await import("@/lib/backupSchedule");
      startBackupSchedule();
    }
    const { startScheduler } = await import("@/lib/scheduler");
    startScheduler();
  }
}
