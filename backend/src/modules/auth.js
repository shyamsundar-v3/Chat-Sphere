import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { Session, User } from "../infrastructure/database.js";
import { route, str, check } from "../shared.js";
import { limiter } from "../infrastructure/redis.js";
const hash = (s) =>
  createHash("sha256")
    .update(s || "")
    .digest("hex");
const cookie = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: process.env.CROSS_SITE === "true" ? "none" : "lax",
});
export function identity(token) {
  try {
    return jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
      audience: "chat-v2",
    });
  } catch {
    return null;
  }
}
export function socketIdentity(ticket) {
  try {
    const { sub, sessionEnd } = jwt.verify(ticket, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
      audience: "chat-v2-socket",
    });
    if (sessionEnd > Date.now() / 1000) return { sub, exp: sessionEnd };
  } catch {
    return null;
  }
}
export function requireUser(req, res, next) {
  check(req.uid, 401, "Sign in required");
  next();
}
export const account = ({
  _id,
  username,
  email,
  name,
  profilePic,
  bio,
  privateAccount,
}) => ({ _id, username, email, name, profilePic, bio, privateAccount });
function access(res, user) {
  res.cookie(
    "jwt",
    jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET, {
      expiresIn: "15m",
      audience: "chat-v2",
    }),
    { ...cookie(), maxAge: 900000 },
  );
  res.json(account(user));
}
async function login(res, user) {
  const token = randomBytes(32).toString("hex"),
    maxAge = 30 * 86400000;
  await Session.create({
    user: user._id,
    hash: hash(token),
    expires: new Date(Date.now() + maxAge),
  });
  res.cookie("refresh", token, { ...cookie(), maxAge });
  access(res, user);
}
export function fields(body) {
  const username = str(body.username, 40),
    email = str(body.email, 254).toLowerCase();
  check(/^[\w.-]+$/.test(username) && /^\S+@\S+\.\S+$/.test(email));
  return { username, email, name: str(body.name, 80) };
}
export async function password(value) {
  str(value, 72, 6);
  check(Buffer.byteLength(value) <= 72);
  return bcrypt.hash(value, 12);
}
export function auth(app) {
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    req.uid = identity(req.cookies.jwt)?.sub;
    next();
  });
  app.post("/api/users/socket-ticket", requireUser, (req, res) => {
    const session = identity(req.cookies.jwt);
    check(session, 401);
    res.json({
      ticket: jwt.sign(
        { sub: req.uid, sessionEnd: session.exp },
        process.env.JWT_SECRET,
        { audience: "chat-v2-socket", expiresIn: "45s" },
      ),
    });
  });
  app.use("/api/users/refresh", limiter("bucket", 180));
  app.use(
    ["/api/users/login", "/api/users/signup"],
    limiter("sliding", 15, 600000),
  );
  app.post(
    "/api/users/signup",
    route(async ({ body }, res) =>
      login(
        res,
        await User.create({
          ...fields(body),
          password: await password(body.password),
        }),
      ),
    ),
  );
  app.post(
    "/api/users/login",
    route(async ({ body }, res) => {
      const user = await User.findOne({
        username: str(body.username, 80),
      }).select("+password");
      check(
        user &&
          (await bcrypt.compare(strPassword(body.password), user.password)),
        401,
        "Invalid username or password",
      );
      await login(res, user);
    }),
  );
  app.post(
    "/api/users/refresh",
    route(async (req, res) => {
      const session = await Session.findOne({
        hash: hash(req.cookies.refresh),
        expires: { $gt: new Date() },
      });
      const user = session && (await User.findById(session.user));
      check(user, 401, "Session expired");
      access(res, user);
    }),
  );
  app.post(
    "/api/users/logout",
    route(async (req, res) => {
      await Session.deleteOne({ hash: hash(req.cookies.refresh) });
      res
        .clearCookie("jwt", cookie())
        .clearCookie("refresh", cookie())
        .json({ message: "Signed out" });
    }),
  );
}
function strPassword(value) {
  str(value, 256);
  return value;
}
