import MessageInput from "./MessageInput";
import { useCallback, useEffect, useState, useRef } from "react";
import { Flex, Button, Text, Box } from "@chakra-ui/react";
import { useRecoilValue } from "recoil";
import { selectedConversationAtom } from "../atoms/messagesAtom";
import userAtom from "../atoms/userAtom";
import { useSocket } from "../context/useSocket";
import { api } from "../api";
import useShowToast from "../hooks/useShowToast";
export default function MessageContainer() {
  const c = useRecoilValue(selectedConversationAtom),
    me = useRecoilValue(userAtom);
  const { socket } = useSocket(),
    toast = useShowToast();
  const [rows, setRows] = useState([]),
    [before, setBefore] = useState(null),
    [typing, setTyping] = useState(false);
  const end = useRef();
  const target = c.group
    ? { conversationId: c._id }
    : { recipientId: c.userId };
  function merge(items) {
    setRows((old) => {
      const map = new Map(old.map((m) => [m.sender + m.clientId, m]));
      for (const m of items) {
        const key = m.sender + m.clientId,
          prev = map.get(key);
        if (prev?._id && !m._id) continue;
        map.set(key, {
          ...m,
          read: [...new Set([...(prev?.read || []), ...(m.read || [])])],
          delivered: [
            ...new Set([...(prev?.delivered || []), ...(m.delivered || [])]),
          ],
        });
      }
      return [...map.values()].sort(
        (a, b) => (a.sequence ?? Infinity) - (b.sequence ?? Infinity),
      );
    });
  }
  const load = useCallback(
    async (cursor) => {
      try {
        const data = await api(
          "messages/" +
            (c.group ? c._id + "?group=1" : c.userId + "?direct=1") +
            (cursor ? "&before=" + cursor : ""),
        );
        merge(data.items);
        setBefore(data.nextCursor);
        if (!cursor)
          requestAnimationFrame(() =>
            end.current?.scrollIntoView({ block: "nearest" }),
          );
      } catch (e) {
        toast("Chat", e.message, "error");
      }
    },
    [c.group, c._id, c.userId, toast],
  );
  useEffect(() => {
    let timer;
    const active = (m) =>
      c.group
        ? m.conversationId === c._id
        : m.conversationId === c._id ||
          (c.mock && m.directPair === [me._id, c.userId].sort().join(":"));
    const receive = (m) => {
      if (active(m)) {
        merge([m]);
        requestAnimationFrame(() =>
          end.current?.scrollIntoView({ block: "nearest" }),
        );
      }
    };
    const hint = (m) => {
      if (
        c.group
          ? m.conversationId === c._id
          : m.uid === c.userId && !m.conversationId
      ) {
        setTyping(true);
        clearTimeout(timer);
        timer = setTimeout(() => setTyping(false), 2500);
      }
    };
    const sync = () => load();
    sync();
    socket?.on("connect", sync);
    socket?.on("newMessage", receive);
    socket?.on("receipt", receive);
    socket?.on("typing", hint);
    return () => {
      clearTimeout(timer);
      socket?.off("connect", sync);
      socket?.off("newMessage", receive);
      socket?.off("receipt", receive);
      socket?.off("typing", hint);
    };
  }, [socket, c.group, c.mock, c.userId, me._id, load, c._id]);
  useEffect(() => {
    const read = () => {
      if (document.visibilityState !== "visible") return;
      for (const m of rows)
        if (
          m.sender !== me._id &&
          !m.read.includes(me._id) &&
          !pending.current.has(m._id)
        ) {
          pending.current.add(m._id);
          api("messages/" + m._id + "/read", "PUT")
            .then((r) => merge([r]))
            .catch(() => pending.current.delete(m._id));
        }
    };
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [rows, me._id]);
  const pending = useRef(new Set());
  async function send(m) {
    merge([{ ...m, status: "Pending" }]);
    const body = { ...target, message: m.text, clientId: m.clientId };
    try {
      const result = socket?.connected
        ? await socket.timeout(8000).emitWithAck("sendMessage", body)
        : await api("messages", "POST", body);
      if (result.error) throw Error(result.error);
      merge([result]);
      requestAnimationFrame(() =>
        end.current?.scrollIntoView({ block: "nearest" }),
      );
    } catch {
      merge([{ ...m, status: "Failed" }]);
    }
  }
  return (
    <Flex flex={70} direction="column" gap={3} minW={0}>
      <Text fontWeight="bold">{c.username}</Text>
      <Box h="400px" overflowY="auto">
        {before && (
          <Button size="xs" onClick={() => load(before)}>
            Older messages
          </Button>
        )}
        {rows.map((m) => (
          <Box
            key={m.sender + m.clientId}
            my={2}
            textAlign={m.sender === me._id ? "right" : "left"}
          >
            {c.group && (
              <Text fontSize="xs">
                {c.members.find((p) => p._id === m.sender)?.username || "You"}
              </Text>
            )}
            <Text overflowWrap="anywhere">{m.text}</Text>
            {m.sender === me._id && (
              <Text fontSize="xs" opacity={0.75}>
                {m.status ||
                  (m.read.length
                    ? "Read"
                    : m.delivered.length
                      ? "Delivered"
                      : "Sent")}{" "}
                {m.status === "Failed" && (
                  <Button size="xs" onClick={() => send(m)}>
                    Retry
                  </Button>
                )}
              </Text>
            )}
          </Box>
        ))}
        <div ref={end} />
      </Box>
      {typing && <Text fontSize="xs">Typing…</Text>}
      <MessageInput me={me} send={send} socket={socket} target={target} />
    </Flex>
  );
}
