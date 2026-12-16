import { useState, useRef } from "react";
import { Flex, Input, Button } from "@chakra-ui/react";
export default function MessageInput({ me, send, socket, target }) {
  const [text, setText] = useState(""),
    last = useRef(0);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) {
          send({ sender: me._id, text, clientId: crypto.randomUUID() });
          setText("");
        }
      }}
    >
      <Flex gap={2}>
        <Input
          value={text}
          placeholder="Message"
          onChange={(e) => {
            setText(e.target.value);
            if (Date.now() - last.current > 1200) {
              socket?.volatile.emit("typing", target);
              last.current = Date.now();
            }
          }}
        />
        <Button type="submit">Send</Button>
      </Flex>
    </form>
  );
}
