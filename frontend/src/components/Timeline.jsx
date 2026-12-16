import { useEffect, useState } from "react";
import { useRecoilState } from "recoil";
import { Button, Spinner, Text } from "@chakra-ui/react";
import postsAtom from "../atoms/postsAtom";
import Post from "./Post";
import { api } from "../api";
export default function Timeline({ url }) {
  const [posts, setPosts] = useRecoilState(postsAtom);
  const [cursor, setCursor] = useState(null),
    [next, setNext] = useState(),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    if (!cursor) setPosts([]);
    setLoading(true);
    api(url + (cursor ? "&cursor=" + cursor : ""))
      .then((data) => {
        if (!active) return;
        setPosts((old) => [
          ...new Map(
            [...(cursor ? old : []), ...data.items].map((p) => [p._id, p]),
          ).values(),
        ]);
        setNext(data.nextCursor);
      })
      .catch((e) => active && setError(e.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [cursor, url, setPosts]);
  return (
    <>
      {posts.map((post) => (
        <Post key={post._id} post={post} postedBy={post.postedBy} />
      ))}
      {loading ? (
        <Spinner />
      ) : error ? (
        <Text>{error}</Text>
      ) : next ? (
        <Button onClick={() => setCursor(next)}>Load more</Button>
      ) : (
        !posts.length && <Text>No posts here yet.</Text>
      )}
    </>
  );
}
