# Put it live on Railway

No database, volume or environment variable is needed. `railway.json` already sets the build, start and health check.

1. Create an empty **private** repository on GitHub.
2. The folder is already a fresh Git repository with nothing committed. Check which email Git will put on the commit. If this prints nothing or a work address, set a personal one with `git config user.email you@example.com`:

```bash
git config user.email
```

```bash
git add -A && git commit -m "Renovation project finance demo"
```

3. Connect and push:

```bash
git remote add origin https://github.com/YOUR-NAME/YOUR-REPO.git
```

```bash
git push -u origin main
```

4. In Railway: **New Project → Deploy from GitHub repo**, and pick the repository.
5. When the deploy is green: **Settings → Networking → Generate Domain**. That address goes on your CV.

Without GitHub, the Railway command line works too: `npm i -g @railway/cli`, then `railway login`, `railway init`, `railway up`.

Keep it at **one instance**. Each instance has its own data.

## After the first deploy, check

- The address opens the sign-in page, and each of the three accounts signs in.
- `/api/health` returns `{"ok":true}`.
- It looks right on your phone.

Do not set `DEMO_LOCKED=false` on the public site.
