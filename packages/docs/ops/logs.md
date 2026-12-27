# Logs

Development logs appear in the terminal. In production, use PM2.

```bash
pm2 logs sabio
pm2 logs sabio --lines 200
```

Standard output goes to `/tmp/sabio-server.log` and errors go to `/tmp/sabio-server-error.log` by default.
