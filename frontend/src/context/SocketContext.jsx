import { useState, useEffect } from "react";
import { io } from "socket.io-client";
import { useRecoilValue, useResetRecoilState } from "recoil";
import userAtom from "../atoms/userAtom";
import {
  selectedConversationAtom,
  conversationsAtom,
} from "../atoms/messagesAtom";
import { refresh, api } from "../api";
import { Context } from "./useSocket";
export function SocketContextProvider({ children }) {
  const user = useRecoilValue(userAtom);
  const [socket, setSocket] = useState(null),
    [onlineUsers, setOnline] = useState([]);
  const reset = useResetRecoilState(selectedConversationAtom),
    clear = useResetRecoilState(conversationsAtom);
  useEffect(() => {
    reset();
    clear();
    setOnline([]);
    if (!user) return;
    const socketURL = import.meta.env.VITE_SOCKET_URL;
    const client = io(
      socketURL || import.meta.env.VITE_API_URL || window.location.origin,
      {
        ...(socketURL && {
          auth: (done) => {
            api("users/socket-ticket", "POST")
              .then(({ ticket }) => done({ ticket }))
              .catch(() => done({ ticket: "" }));
          },
        }),
        withCredentials: true,
        transports: ["websocket"],
      },
    );
    let active = true,
      timer;
    const renew = async () => {
      try {
        if ((await refresh()) && active) client.connect();
      } catch {
        if (active) timer = setTimeout(renew, 5000);
      }
    };
    client.on("connect_error", (e) => {
      if (e.message === "Unauthorized") renew();
    });
    client.on("disconnect", (reason) => {
      if (reason === "io server disconnect") renew();
    });
    client.on("getOnlineUsers", setOnline);
    async function delivered(m) {
      if (m.sender !== user._id && !m.delivered?.includes(user._id))
        await api("messages/" + m._id + "/delivered", "PUT");
    }
    client.on("newMessage", (m) => delivered(m).catch(() => {}));
    const sync = () =>
      client.timeout(7000).emit("sync", {}, async (err, rows) => {
        if (err || !Array.isArray(rows)) return;
        try {
          await Promise.all(rows.map(delivered));
          if (active && rows.length === 50) timer = setTimeout(sync, 20000);
        } catch {
          if (active) timer = setTimeout(sync, 30000);
        }
      });
    client.on("connect", sync);
    setSocket(client);
    return () => {
      active = false;
      clearTimeout(timer);
      client.close();
      setSocket(null);
    };
  }, [user, reset, clear]);
  return (
    <Context.Provider value={{ socket, onlineUsers }}>
      {children}
    </Context.Provider>
  );
}
