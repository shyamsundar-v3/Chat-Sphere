import { Button } from "@chakra-ui/react";
import { FiMessageCircle } from "react-icons/fi";
import { Link } from "react-router-dom";

export default function MessageLink({ person, label }) {
  return (
    <Button
      as={Link}
      to="/chat"
      state={{
        recipient: {
          _id: person._id,
          username: person.username,
          profilePic: person.profilePic,
        },
      }}
      size="sm"
      colorScheme="teal"
      variant={label ? "solid" : "ghost"}
      aria-label={"Message @" + person.username}
      gap={2}
    >
      <FiMessageCircle size={18} />
      {label && "Message"}
    </Button>
  );
}
