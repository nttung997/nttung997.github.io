# Folio

A mobile-first blog. Register, sign in, write and edit your own posts, comment, and update a profile. The API is a Vite middleware, and the database is `db.json` in this folder. Commit that file when posts change.

Run it with `npm install` and `npm run dev`. The same API is attached to `npm run preview`. GitHub Pages does not run it.

Sign in as `nttung997@example.com` / `password` to edit the imported articles, or `minh@example.com` / `password` to see that another writer cannot. Sessions live in the server process, so restarting Vite signs everyone out. Passwords are stored in `db.json` so login can work. API responses never send them back.

The ten published articles are seeded as HTML. Their photos are in `public/images`. The PNJ and SGN/VJC price charts were not migrated; the milestone numbers remain in the prose. A post written in the app is plain text.

## Where state lives

- Form state is `useState` inside each screen in `src/pages`.
- Global state is the session in `src/auth/AuthContext.jsx`.
- Server state is `src/api/client.js` and `src/api/useResource.js`.
- Authorization is the route guard in `src/components/RequireAuth.jsx`, plus `401` and `403` from `server/api.js`.
- Shared pieces are in `src/components`.
