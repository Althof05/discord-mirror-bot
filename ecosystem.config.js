module.exports = {
  apps: [
    {
      name: "discord-mirror-bot",
      script: "miror.js",

      // Optimasi Node.js
      node_args: "--max-old-space-size=256 --expose-gc",

      // Pengaturan auto-restart
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "200M",

      // Penanganan error
      min_uptime: "10s",
      max_restarts: 10,
      restart_delay: 3000,

      // Variabel environment
      env: {
        NODE_ENV: "production",
        TZ: "Asia/Jakarta",
      },

      // Logging
      error_file: "./logs/error.log",
      out_file: "./logs/output.log",
      log_date_format: "YYYY-MM-DD HH:mm:ss Z",
      merge_logs: true,

      // Restart mingguan untuk stabilitas
      cron_restart: "0 3 * * 0", // Minggu jam 3 pagi

      // Kill timeout
      kill_timeout: 5000,

      // Monitoring
      pmx: true,
      instance_var: "INSTANCE_ID",
    },
  ],
};
