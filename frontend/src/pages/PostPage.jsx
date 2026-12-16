import { request as fetch } from "../api";
import { api } from "../api";
import { useState } from "react";
import { Text, Flex, Box, Divider } from "@chakra-ui/layout";
import { Avatar } from "@chakra-ui/avatar";
import { Image } from "@chakra-ui/image";
import { DeleteIcon } from "@chakra-ui/icons";
import Actions from "../components/Actions";
import { useEffect } from "react";
import { Button, Spinner } from "@chakra-ui/react";
import Comment from "../components/Comment";
import useGetUserProfile from "../hooks/useGetUserProfile";
import useShowToast from "../hooks/useShowToast";
import { useParams, useNavigate } from "react-router-dom";
import { useRecoilState, useRecoilValue } from "recoil";
import userAtom from "../atoms/userAtom";
import { formatDistanceToNow } from "date-fns";
import postsAtom from "../atoms/postsAtom";

const PostPage = () => {
  const { user, loading } = useGetUserProfile();
  const [posts, setPosts] = useRecoilState(postsAtom);
  const showToast = useShowToast();
  const { pid } = useParams();
  const currentUser = useRecoilValue(userAtom);
  const navigate = useNavigate();

  const currentPost = posts.find((p) => p._id === pid);
  const [cursor, setCursor] = useState(null);
  async function more() {
    try {
      const data = await api(
        "posts/" + pid + "/comments?limit=20&cursor=" + cursor,
      );
      setPosts((old) =>
        old.map((p) =>
          p._id !== pid ? p : { ...p, replies: [...p.replies, ...data.items] },
        ),
      );
      setCursor(data.nextCursor);
    } catch (e) {
      showToast("Error", e.message, "error");
    }
  }
  async function replyTo(parentId) {
    const text = prompt("Reply");
    if (!text) return;
    try {
      const data = await api("posts/reply/" + pid, "PUT", { text, parentId });
      setPosts((old) =>
        old.map((p) =>
          p._id !== pid
            ? p
            : {
                ...p,
                commentCount: p.commentCount + 1,
                replies: [data, ...p.replies],
              },
        ),
      );
    } catch (e) {
      showToast("Error", e.message, "error");
    }
  }
  function thread(parent = null, depth = 0) {
    return currentPost.replies
      .filter(
        (r) =>
          (r.parentId || null) === parent ||
          (!parent &&
            r.parentId &&
            !currentPost.replies.some((p) => p._id === r.parentId)),
      )
      .map((r) => (
        <Box key={r._id} ml={depth < 5 && depth ? 5 : 0}>
          {r.parentId && !depth && (
            <Text fontSize="xs">Reply to an older comment</Text>
          )}
          <Comment reply={r} />
          {currentUser && (
            <Button size="xs" onClick={() => replyTo(r._id)}>
              Reply
            </Button>
          )}
          {thread(r._id, depth + 1)}
        </Box>
      ));
  }
  useEffect(() => {
    const getPost = async () => {
      setPosts([]);
      try {
        const res = await fetch(`/api/posts/${pid}`);
        const data = await res.json();
        if (data.error) {
          showToast("Error", data.error, "error");
          return;
        }

        const last = data.replies.at(-1);
        setCursor(
          last && data.commentCount > data.replies.length
            ? "0_" + Date.parse(last.createdAt) + "_" + last._id
            : null,
        );
        setPosts([data]);
      } catch (error) {
        showToast("Error", error.message, "error");
      }
    };
    getPost();
  }, [showToast, pid, setPosts]);

  const handleDeletePost = async () => {
    try {
      if (!window.confirm("Are you sure you want to delete this post?")) return;

      const res = await fetch(`/api/posts/${currentPost._id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (data.error) {
        showToast("Error", data.error, "error");
        return;
      }
      showToast("Success", "Post deleted", "success");
      navigate(`/${user.username}`);
    } catch (error) {
      showToast("Error", error.message, "error");
    }
  };

  if (!user && loading) {
    return (
      <Flex justifyContent={"center"}>
        <Spinner size={"xl"} />
      </Flex>
    );
  }

  if (!currentPost || !user || user._id !== currentPost.postedBy) return null;

  return (
    <>
      <Flex>
        <Flex w={"full"} alignItems={"center"} gap={"3"}>
          <Avatar src={user.profilePic} size={"md"} name="Mark Zuckerberg" />
          <Flex>
            <Text fontSize={"sm"} fontWeight={"bold"}>
              {user.username}
            </Text>
            <Image src="/verified.png" w="4" h="4" ml={4} />
          </Flex>
        </Flex>
        <Flex gap={4} alignItems={"center"}>
          <Text
            fontSize={"xs"}
            width={36}
            textAlign={"right"}
            color={"gray.light"}
          >
            {formatDistanceToNow(new Date(currentPost.createdAt))} ago
          </Text>

          {currentUser?._id === user._id && (
            <DeleteIcon
              size={20}
              onClick={handleDeletePost}
              cursor={"pointer"}
            />
          )}
        </Flex>
      </Flex>
      <Text>{currentPost.text}</Text>

      {currentPost.img && (
        <Box
          borderRadius={6}
          overflow={"hidden"}
          border={"1px solid"}
          borderColor={"gray.light"}
        >
          {currentPost.video ? (
            <video controls src={currentPost.img} />
          ) : (
            <Image src={currentPost.img} w={"full"} />
          )}
        </Box>
      )}

      <Flex gap={3} my={3}>
        <Actions post={currentPost} />
      </Flex>

      <Divider my={4} />

      {currentUser && (
        <Button
          size="xs"
          onClick={async () => {
            const reason = prompt("Reason for report");
            if (reason)
              try {
                await api("posts/" + pid + "/report", "POST", { reason });
                showToast("Report sent", "Thank you", "success");
              } catch (e) {
                showToast("Error", e.message, "error");
              }
          }}
        >
          Report
        </Button>
      )}
      {thread()}
      {cursor && <Button onClick={more}>Older replies</Button>}
    </>
  );
};

export default PostPage;
