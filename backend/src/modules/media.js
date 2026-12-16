import { v2 as cloud } from "cloudinary";
import { Media, event } from "../infrastructure/database.js";
import { check, route, str } from "../shared.js";
import { requireUser } from "./auth.js";
export function media(app) {
  cloud.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  app.post(
    "/api/media/sign",
    requireUser,
    route(async ({ uid, body }, res) => {
      const config = cloud.config();
      check(
        config.cloud_name && config.api_key && config.api_secret,
        503,
        "Media uploads are not configured",
      );
      const video = body.video === true;
      const publicId = "chat/" + uid + "/" + crypto.randomUUID();
      const params = {
        timestamp: Math.floor(Date.now() / 1000),
        public_id: publicId,
        overwrite: "false",
        allowed_formats: video ? "mp4,webm,mov" : "jpg,jpeg,png,webp",
        eager: video
          ? "w_360,h_240,c_fill,so_0,f_jpg|w_720,c_limit,f_mp4"
          : "w_360,h_240,c_fill",
      };
      await Media.create({ owner: uid, publicId, video, state: "pending" });
      res.json({
        ...params,
        signature: cloud.utils.api_sign_request(
          params,
          cloud.config().api_secret,
        ),
        api_key: cloud.config().api_key,
        url:
          "https://api.cloudinary.com/v1_1/" +
          cloud.config().cloud_name +
          "/" +
          (video ? "video" : "image") +
          "/upload",
      });
    }),
  );
}
export async function verify(uid, value, avatar = false) {
  if (!value) return {};
  const publicId = str(value, 160);
  const asset = await Media.findOne({ owner: uid, publicId, state: "pending" });
  check(asset && !(avatar && asset.video));
  const video = asset.video,
    resource_type = video ? "video" : "image";
  const info = await cloud.api.resource(publicId, { resource_type });
  check(
    info.resource_type === resource_type &&
      info.bytes <= (video ? 25 : 5) * 1048576 &&
      (video
        ? ["mp4", "webm", "mov"]
        : ["jpg", "jpeg", "png", "webp"]
      ).includes(info.format),
    400,
    "Unsupported or oversized upload",
  );
  return {
    mediaId: publicId,
    video,
    img: video
      ? cloud.url(publicId, {
          resource_type,
          width: 720,
          crop: "limit",
          format: "mp4",
        })
      : info.secure_url,
    thumbnail: cloud.url(publicId, {
      resource_type,
      width: 360,
      height: 240,
      crop: "fill",
      ...(video && { start_offset: 0, format: "jpg" }),
    }),
  };
}
export async function claim(session, asset) {
  if (!asset.mediaId) return;
  check(
    (
      await Media.updateOne(
        { publicId: asset.mediaId, state: "pending" },
        { state: "used" },
        { session },
      )
    ).modifiedCount,
  );
  await event(session, "MEDIA_UPLOADED", { publicId: asset.mediaId });
}
export async function cleanup() {
  const asset = await Media.findOneAndUpdate(
    {
      $or: [
        { state: "discard" },
        {
          state: "pending",
          createdAt: { $lt: new Date(Date.now() - 7200000) },
        },
      ],
    },
    { state: "discard" },
  );
  if (!asset) return;
  await cloud.uploader.destroy(asset.publicId, {
    resource_type: asset.video ? "video" : "image",
    invalidate: true,
  });
  await asset.deleteOne();
}
