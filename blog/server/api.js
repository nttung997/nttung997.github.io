import { randomUUID } from 'node:crypto'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { limits } from '../src/domain/limits.js'

const dbFile = resolve(dirname(fileURLToPath(import.meta.url)), '../db.json')

function clean(value) {
  return String(value ?? '').trim()
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

function presentMe(user) {
  return { id: user.id, name: user.name, email: user.email, bio: user.bio }
}

function presentAuthor(user) {
  return { id: user.id, name: user.name, bio: user.bio }
}

function presentPost(db, post) {
  const author = db.users.find((item) => item.id === post.authorId)
  return {
    id: post.id,
    title: post.title,
    summary: post.summary || '',
    format: post.format || 'text',
    body: post.body,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
    author: author ? { id: author.id, name: author.name } : { id: post.authorId, name: 'Unknown' },
  }
}

function presentComment(db, comment) {
  const author = db.users.find((item) => item.id === comment.authorId)
  return {
    id: comment.id,
    postId: comment.postId,
    body: comment.body,
    createdAt: comment.createdAt,
    author: author ? { id: author.id, name: author.name } : { id: comment.authorId, name: 'Unknown' },
  }
}

async function readDb() {
  const raw = await readFile(dbFile, 'utf8')
  return JSON.parse(raw)
}

async function writeDb(db) {
  const tmp = `${dbFile}.tmp`
  const payload = `${JSON.stringify(db, null, 2)}\n`
  await writeFile(tmp, payload)
  try {
    await rename(tmp, dbFile)
  } catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EEXIST') throw error
    await writeFile(dbFile, payload)
    await unlink(tmp)
  }
}

function createMiddleware() {
  const sessions = new Map()
  let queue = Promise.resolve()

  function enqueue(task) {
    const run = queue.then(task, task)
    queue = run.then(
      () => {},
      () => {},
    )
    return run
  }

  function findUser(db, header) {
    const token = header.startsWith('Bearer ') ? header.slice(7) : ''
    if (!token) return null
    const userId = sessions.get(token)
    if (!userId) return null
    return db.users.find((item) => item.id === userId) ?? null
  }

  async function dispatch(method, pathname, header, body) {
    if (method === 'POST' && pathname === '/api/auth/register') {
      const name = clean(body?.name)
      const email = clean(body?.email).toLowerCase()
      const password = String(body?.password ?? '')
      if (!name || name.length > limits.name) return fail(400, 'Enter a name.')
      if (!isEmail(email)) return fail(400, 'Enter a valid email.')
      if (password.length < limits.password) return fail(400, `Use at least ${limits.password} characters.`)
      return enqueue(async () => {
        const db = await readDb()
        if (db.users.some((item) => item.email === email)) return fail(409, 'That email is already registered.')
        const user = { id: randomUUID(), name, email, password, bio: '' }
        const token = randomUUID()
        db.users.push(user)
        sessions.set(token, user.id)
        await writeDb(db)
        return ok({ token, user: presentMe(user) }, 201)
      })
    }

    if (method === 'POST' && pathname === '/api/auth/login') {
      const email = clean(body?.email).toLowerCase()
      const password = String(body?.password ?? '')
      return enqueue(async () => {
        const db = await readDb()
        const user = db.users.find((item) => item.email === email && item.password === password)
        if (!user) return fail(401, 'Email or password does not match.')
        const token = randomUUID()
        sessions.set(token, user.id)
        return ok({ token, user: presentMe(user) })
      })
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      const token = header.startsWith('Bearer ') ? header.slice(7) : ''
      sessions.delete(token)
      return ok({ ok: true })
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
      return enqueue(async () => {
        const db = await readDb()
        const user = findUser(db, header)
        if (!user) return fail(401, 'Sign in to continue.')
        return ok(presentMe(user))
      })
    }

    if (method === 'GET' && pathname === '/api/posts') {
      return enqueue(async () => {
        const db = await readDb()
        const posts = db.posts
          .slice()
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((post) => presentPost(db, post))
        return ok(posts)
      })
    }

    if (method === 'POST' && pathname === '/api/posts') {
      return enqueue(async () => {
        const db = await readDb()
        const user = findUser(db, header)
        if (!user) return fail(401, 'Sign in to continue.')
        const title = clean(body?.title)
        const text = clean(body?.body)
        if (!title || title.length > limits.title) return fail(400, 'Enter a title.')
        if (!text || text.length > limits.body) return fail(400, 'Write the post before saving.')
        const now = new Date().toISOString()
        const post = {
          id: randomUUID(),
          authorId: user.id,
          title,
          summary: '',
          format: 'text',
          body: text,
          createdAt: now,
          updatedAt: now,
        }
        db.posts.push(post)
        await writeDb(db)
        return ok(presentPost(db, post), 201)
      })
    }

    const comments = pathname.match(/^\/api\/posts\/(?<id>[^/]+)\/comments$/)
    if (comments && method === 'GET') {
      return enqueue(async () => {
        const db = await readDb()
        const post = db.posts.find((item) => item.id === comments.groups.id)
        if (!post) return fail(404, 'That post is gone.')
        const list = db.comments
          .filter((item) => item.postId === post.id)
          .slice()
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
          .map((comment) => presentComment(db, comment))
        return ok(list)
      })
    }

    if (comments && method === 'POST') {
      return enqueue(async () => {
        const db = await readDb()
        const user = findUser(db, header)
        if (!user) return fail(401, 'Sign in to comment.')
        const post = db.posts.find((item) => item.id === comments.groups.id)
        if (!post) return fail(404, 'That post is gone.')
        const text = clean(body?.body)
        if (!text || text.length > limits.comment) return fail(400, 'Write a comment first.')
        const comment = {
          id: randomUUID(),
          postId: post.id,
          authorId: user.id,
          body: text,
          createdAt: new Date().toISOString(),
        }
        db.comments.push(comment)
        await writeDb(db)
        return ok(presentComment(db, comment), 201)
      })
    }

    const postPath = pathname.match(/^\/api\/posts\/(?<id>[^/]+)$/)
    if (postPath && method === 'GET') {
      return enqueue(async () => {
        const db = await readDb()
        const post = db.posts.find((item) => item.id === postPath.groups.id)
        if (!post) return fail(404, 'That post is gone.')
        return ok(presentPost(db, post))
      })
    }

    if (postPath && method === 'PATCH') {
      return enqueue(async () => {
        const db = await readDb()
        const user = findUser(db, header)
        if (!user) return fail(401, 'Sign in to continue.')
        const post = db.posts.find((item) => item.id === postPath.groups.id)
        if (!post) return fail(404, 'That post is gone.')
        if (post.authorId !== user.id) return fail(403, 'Only the author can change this post.')
        const title = clean(body?.title)
        const text = clean(body?.body)
        if (!title || title.length > limits.title) return fail(400, 'Enter a title.')
        if (!text || text.length > limits.body) return fail(400, 'Write the post before saving.')
        post.title = title
        post.body = text
        if (body?.format === 'html' || body?.format === 'text') post.format = body.format
        post.updatedAt = new Date().toISOString()
        await writeDb(db)
        return ok(presentPost(db, post))
      })
    }

    if (postPath && method === 'DELETE') {
      return enqueue(async () => {
        const db = await readDb()
        const user = findUser(db, header)
        if (!user) return fail(401, 'Sign in to continue.')
        const post = db.posts.find((item) => item.id === postPath.groups.id)
        if (!post) return fail(404, 'That post is gone.')
        if (post.authorId !== user.id) return fail(403, 'Only the author can change this post.')
        db.posts = db.posts.filter((item) => item.id !== post.id)
        db.comments = db.comments.filter((item) => item.postId !== post.id)
        await writeDb(db)
        return ok({ ok: true })
      })
    }

    const commentPath = pathname.match(/^\/api\/comments\/(?<id>[^/]+)$/)
    if (commentPath && method === 'DELETE') {
      return enqueue(async () => {
        const db = await readDb()
        const user = findUser(db, header)
        if (!user) return fail(401, 'Sign in to continue.')
        const comment = db.comments.find((item) => item.id === commentPath.groups.id)
        if (!comment) return fail(404, 'That comment is gone.')
        if (comment.authorId !== user.id) return fail(403, 'Only the author can remove this comment.')
        db.comments = db.comments.filter((item) => item.id !== comment.id)
        await writeDb(db)
        return ok({ ok: true })
      })
    }

    const userPosts = pathname.match(/^\/api\/users\/(?<id>[^/]+)\/posts$/)
    if (userPosts && method === 'GET') {
      return enqueue(async () => {
        const db = await readDb()
        const user = db.users.find((item) => item.id === userPosts.groups.id)
        if (!user) return fail(404, 'That writer is not here.')
        const posts = db.posts
          .filter((item) => item.authorId === user.id)
          .slice()
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((post) => presentPost(db, post))
        return ok(posts)
      })
    }

    const userPath = pathname.match(/^\/api\/users\/(?<id>[^/]+)$/)
    if (userPath && method === 'GET') {
      return enqueue(async () => {
        const db = await readDb()
        const user = db.users.find((item) => item.id === userPath.groups.id)
        if (!user) return fail(404, 'That writer is not here.')
        return ok(presentAuthor(user))
      })
    }

    if (method === 'PATCH' && pathname === '/api/profile') {
      return enqueue(async () => {
        const db = await readDb()
        const user = findUser(db, header)
        if (!user) return fail(401, 'Sign in to continue.')
        const name = clean(body?.name)
        const bio = clean(body?.bio)
        if (!name || name.length > limits.name) return fail(400, 'Enter a name.')
        if (bio.length > limits.bio) return fail(400, `Keep the bio under ${limits.bio} characters.`)
        user.name = name
        user.bio = bio
        await writeDb(db)
        return ok(presentMe(user))
      })
    }

    return fail(404, 'That API route is not here.')
  }

  return async function apiMiddleware(req, res, next) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (!url.pathname.startsWith('/api/')) {
      next()
      return
    }
    try {
      const payload = await readRequestBody(req)
      const result = await dispatch(req.method ?? 'GET', url.pathname, req.headers.authorization ?? '', payload)
      send(res, result.status, result.body)
    } catch (error) {
      send(res, 500, { message: error.message || 'The request failed.' })
    }
  }
}

function ok(body, status = 200) {
  return { status, body }
}

function fail(status, message) {
  return { status, body: { message } }
}

function readRequestBody(req) {
  return new Promise((resolvePromise, reject) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw) {
        resolvePromise(null)
        return
      }
      try {
        resolvePromise(JSON.parse(raw))
      } catch {
        resolvePromise(null)
      }
    })
    req.on('error', reject)
  })
}

function send(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

export function apiPlugin() {
  const middleware = createMiddleware()
  return {
    name: 'folio-api',
    configureServer(server) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware)
    },
  }
}
