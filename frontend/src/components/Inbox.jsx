import { useCallback, useState, useEffect } from "react";
import {
  Button,
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverBody,
  Checkbox,
  Text,
  Stack,
} from "@chakra-ui/react";
import { FiBell } from "react-icons/fi";
import { api } from "../api";
import { useSocket } from "../context/useSocket";
import useShowToast from "../hooks/useShowToast";
const kinds = {
  POST_LIKED: "liked a post",
  COMMENT_CREATED: "commented",
  MESSAGE_SENT: "sent a message",
  USER_FOLLOWED: "followed you",
  FOLLOW_REQUEST: "requested to follow you",
};
export default function Inbox() {
  const { socket } = useSocket();
  const [data, set] = useState({ items: [], preferences: {} });
  const [requests, setRequests] = useState([]);
  const toast = useShowToast();
  const fail = useCallback(
    (e) => toast("Notifications", e.message, "error"),
    [toast],
  );
  const load = useCallback(() => {
    api("notifications").then(set).catch(fail);
    api("users/requests").then(setRequests).catch(fail);
  }, [fail]);
  useEffect(() => {
    load();
    socket?.on("notification", load);
    socket?.on("connect", load);
    return () => {
      socket?.off("notification", load);
      socket?.off("connect", load);
    };
  }, [socket, load]);
  return (
    <Popover onOpen={load}>
      <PopoverTrigger>
        <Button size="sm" aria-label="Notifications">
          <FiBell /> {data.unread || 0}
        </Button>
      </PopoverTrigger>
      <PopoverContent>
        <PopoverBody maxH="60vh" overflowY="auto">
          <Stack>
            <Button
              size="sm"
              onClick={() =>
                api("notifications/all/read", "PUT").then(load).catch(fail)
              }
            >
              Mark all read
            </Button>
            {requests.map((r) => (
              <div key={r._id}>
                {r.followerId.username}{" "}
                {["Approve", "Decline"].map((action, i) => (
                  <Button
                    key={action}
                    size="xs"
                    onClick={() =>
                      api(
                        "users/requests/" + r.followerId._id,
                        i ? "DELETE" : "PUT",
                      )
                        .then(load)
                        .catch(fail)
                    }
                  >
                    {action}
                  </Button>
                ))}
              </div>
            ))}
            {data.items.map((n) => (
              <Text
                as="button"
                textAlign="left"
                key={n._id}
                fontWeight={n.read ? "normal" : "bold"}
                onClick={() =>
                  api("notifications/" + n._id + "/read", "PUT")
                    .then(load)
                    .catch(fail)
                }
              >
                {n.actor?.username} {kinds[n.kind]}{" "}
                {n.count > 1 ? "×" + n.count : ""}
              </Text>
            ))}
            {data.nextCursor && (
              <Button
                onClick={() =>
                  api("notifications?cursor=" + data.nextCursor)
                    .then((d) =>
                      set({ ...d, items: [...data.items, ...d.items] }),
                    )
                    .catch(fail)
                }
              >
                Older
              </Button>
            )}
            <Text fontWeight="bold">Notify me about</Text>
            {[...Object.keys(kinds), ...(data.channels || [])].map((k) => (
              <Checkbox
                key={k}
                isChecked={
                  k in kinds
                    ? data.preferences[k] !== false
                    : data.preferences[k] === true
                }
                onChange={(e) =>
                  api("notifications/preferences", "PUT", {
                    ...data.preferences,
                    [k]: e.target.checked,
                  })
                    .then(load)
                    .catch(fail)
                }
              >
                {k.toLowerCase().replaceAll("_", " ")}
              </Checkbox>
            ))}
          </Stack>
        </PopoverBody>
      </PopoverContent>
    </Popover>
  );
}
