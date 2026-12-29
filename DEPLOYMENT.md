# Deployment guide

How to put the store online: database on MongoDB Atlas, API on Render, website on Vercel.

```
Visitor -> Vercel (website) -> /api and /uploads are forwarded -> Render (API + image disk) -> MongoDB Atlas
```

Visitors only ever use the Vercel address, so sign-in cookies work without special settings.

Do the steps in order. You need accounts on GitHub, MongoDB Atlas, Render (paid Starter service) and Vercel. Vercel's free Hobby plan is for non-commercial use; a real store needs Pro.

## 1. MongoDB Atlas

1. Sign in at https://cloud.mongodb.com and open your cluster.
2. **Database Access > Add New Database User.** Create a user for the live site with a generated password (letters and numbers only, so it needs no escaping in the address). Give it **Read and write to any database**.
3. **Connect > Drivers.** Copy the address and put in the user, the password and a database name:

   `mongodb+srv://USER:PASSWORD@CLUSTER.mongodb.net/ecommerce_prod?retryWrites=true&w=majority`

   Use a new name such as `ecommerce_prod` for the live store. Atlas creates it on first use. If you reuse the development database, local testing changes live orders.
4. **Network Access.** You add Render's addresses here in step 3.

## 2. GitHub

The API and the website are separate repositories. In each folder:

```
git status
git add .
git commit -m "Prepare for deployment"
git push
```

Before the commit, check that `git status` does not list `.env`. Keep both repositories private.

## 3. Render (API)

1. In the Render dashboard choose **New > Blueprint** and select the `eComBackEnd` repository. Render reads `render.yaml`.
2. Fill in the values it asks for:

   | Variable | Value |
   |---|---|
   | `MONGODB_URI` | The address from step 1 |
   | `CORS_ORIGINS` | `https://YOUR-APP.vercel.app` (your best guess; corrected in step 5) |
   | `FRONTEND_URL` | The same address, without a `/` at the end |
   | `SEED_ADMIN_EMAIL` | Your own email address |
   | `SEED_ADMIN_PASSWORD` | At least 8 characters with letters and numbers |

3. Create it. The first start fails until Atlas lets Render in: open the service, choose **Connect > Outbound**, copy the addresses, and add each one in Atlas under **Network Access**. Then choose **Manual Deploy**.
4. Open `https://YOUR-SERVICE.onrender.com/api/health`. It must show `"database":"connected"`.
5. Open the service's **Shell** and run `npm run seed` once. This creates your admin account. Then delete `SEED_ADMIN_PASSWORD` from **Environment**.

### The same settings, if you create the service by hand

| Setting | Value |
|---|---|
| Type / runtime | Web Service / Node |
| Root directory | Leave empty |
| Build command | `npm ci --omit=dev` |
| Start command | `npm start` |
| Health check path | `/api/health` |
| Plan | Starter or higher (free has no disk, sleeps, and blocks email) |
| Disk mount path | `/var/data`, 1 GB |

### All environment variables

| Variable | Needed | Value |
|---|---|---|
| `NODE_ENV` | Yes | `production` |
| `MONGODB_URI` | Yes, secret | Atlas address |
| `CORS_ORIGINS`, `FRONTEND_URL` | Yes | Website address |
| `JWT_SECRET`, `PAYMENT_WEBHOOK_SECRET` | Yes, secret | Two different random values. The Blueprint generates them |
| `UPLOAD_DIR` | Yes | `/var/data/uploads` |
| `PAYMENT_PROVIDER` | Yes | `none` (cash on delivery only) |
| `COOKIE_SAMESITE` | Yes | `lax` |
| `TRUST_PROXY` | Yes | Start with `1`, then see step 5 |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | For email | From your email provider. Use port 587 or 465 |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | Once | For `npm run seed` |
| `ACCESS_TOKEN_MINUTES`, `REFRESH_TOKEN_DAYS` | No | Default 15 and 7 |
| `PORT` | No | Render sets it |

To make a secret by hand: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`

Without the `SMTP_*` values the shop works, but no email is sent, so customers cannot reset a forgotten password.

## 4. Vercel (website)

1. In `vercel.json` of the website, replace **both** `https://replace-with-your-render-address.invalid` with your Render address. Commit and push.
2. In Vercel choose **Add New > Project** and import the website repository.

   | Setting | Value |
   |---|---|
   | Framework preset | Angular |
   | Root directory | Leave as it is |
   | Install / build command | `npm ci` / `npm run build` (from `vercel.json`) |
   | Output directory | `dist/e-com-front-end` (from `vercel.json`) |
   | Node version | 22.x (from `package.json`) |
   | Environment variables | None. Never put the database address or any secret here |

3. Deploy and note the address Vercel gives you.

## 5. Connect the two

1. In Render, set `CORS_ORIGINS` and `FRONTEND_URL` to the exact Vercel address. With your own domain, use that; separate several `CORS_ORIGINS` with commas.
2. **Check `TRUST_PROXY`.** Open the website, then the Render **Logs**. Each request line starts with an address. Compare it with your own from https://whatismyipaddress.com (compare IPv4 with IPv4).
   - Same: finished.
   - Different: raise `TRUST_PROXY` by 1, save, and look again. Stop at the first value that matches.

   If it is too low, all visitors share one limit of 20 sign-in attempts per 15 minutes. If it is too high, attackers can avoid the limit.

## 6. Fill the shop

A new database has no products. Sign in as the admin and add, under `/admin`: categories, products, stock, a delivery zone and a delivery method that allows cash on delivery. Checkout needs a zone and a method.

**Only if you reuse the development database:** its product photos are on your computer, not in the database. Add your SSH key to Render, then run this in the API folder. The address is under **Connect > SSH**.

```
scp -s -r uploads YOUR_SERVICE@ssh.singapore.render.com:/var/data/
```

Before opening the shop, also remove the sample products (they show real brands from dummyjson.com) and disable the `@example.com` accounts.

## 7. Test the live site

- [ ] `/api/health` on the Vercel address shows `connected`
- [ ] Admin sign-in works, and you are still signed in after a page refresh
- [ ] A new customer can register, sign in and sign out
- [ ] Opening `/products` directly and refreshing it works
- [ ] A product photo can be uploaded, and still shows after restarting the service in Render
- [ ] Checkout offers cash on delivery only, and the order appears in `/admin`
- [ ] The order can be moved through to delivered
- [ ] "Forgot password" sends an email whose link opens the Vercel address
- [ ] The address in the Render logs is your own (step 5)
- [ ] `.env` is in neither GitHub repository

## If something goes wrong

| What you see | What to do |
|---|---|
| Render: `MongoDB Atlas refused the connection` | Add Render's outbound addresses in Atlas under Network Access |
| Render: `MongoDB rejected the username or password` | Check the user and password in `MONGODB_URI` |
| Render: `Set these variables in production` | Add the variables it names |
| Website: "We could not reach the store", or 502 and 404 on `/api` | Check the Render address in `vercel.json`, then deploy again |
| Photos disappear after a deploy | `UPLOAD_DIR` must be `/var/data/uploads` and the disk mounted at `/var/data` |
| "Too many requests" for everyone | `TRUST_PROXY` is too low (step 5) |

## Good to know

- Turn on backups in Atlas and check the disk snapshots in Render. Uploaded photos are only on that disk.
- A service with a disk runs as a single copy and is offline for a short time during each deploy.
- Every minute the API cancels online orders that were not paid in time. Cash on delivery orders are never cancelled by it.
- Online payment stays off until a real gateway is added in `services/paymentProvider.js`. The test gateway cannot be started in production.
