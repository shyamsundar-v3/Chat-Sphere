import { request as fetch } from "../api";
import { api } from "../api";
import { Results } from "../components/People";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Box,
  Button,
  Flex,
  Input,
  Skeleton,
  SkeletonCircle,
  Text,
  useColorModeValue,
} from "@chakra-ui/react";
import Conversation from "../components/Conversation";
import { GiConversation } from "react-icons/gi";
import MessageContainer from "../components/MessageContainer";
import { useEffect, useState } from "react";
import useShowToast from "../hooks/useShowToast";
import { useRecoilState, useRecoilValue } from "recoil";
import {
  conversationsAtom,
  selectedConversationAtom,
} from "../atoms/messagesAtom";
import userAtom from "../atoms/userAtom";
import { useSocket } from "../context/useSocket";

const ChatPage = () => {
  const showToast = useShowToast();
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [conversations, setConversations] = useRecoilState(conversationsAtom);
  const [selectedConversation, setSelectedConversation] = useRecoilState(
    selectedConversationAtom,
  );
  const [searchText, setSearchText] = useState("");
  const location = useLocation();
  const navigate = useNavigate();
  const currentUser = useRecoilValue(userAtom);
  const { socket, onlineUsers } = useSocket();

  useEffect(() => {
    const getConversations = async () => {
      try {
        const res = await fetch("/api/messages/conversations");
        const data = await res.json();
        if (data.error) {
          showToast("Error", data.error, "error");
          return;
        }

        setConversations(data);
      } catch (error) {
        showToast("Error", error.message, "error");
      } finally {
        setLoadingConversations(false);
      }
    };

    getConversations();

    socket?.on("connect", getConversations);
    socket?.on("newMessage", getConversations);
    return () => {
      socket?.off("connect", getConversations);
      socket?.off("newMessage", getConversations);
    };
  }, [socket, showToast, setConversations]);

  const term = searchText.trim().replace(/^@/, "");
  const path = "users/search?q=" + encodeURIComponent(term);
  useEffect(() => {
    const person = location.state?.recipient;
    if (!person || person._id === currentUser._id) return;
    setSelectedConversation({
      _id: "direct:" + person._id,
      mock: true,
      userId: person._id,
      username: person.username,
      userProfilePic: person.profilePic,
    });
    setSearchText("");
    navigate("/chat", { replace: true, state: null });
  }, [location.state, currentUser._id, navigate, setSelectedConversation]);

  return (
    <Box
      position={"absolute"}
      left={"50%"}
      w={{ lg: "750px", md: "80%", base: "100%" }}
      p={4}
      transform={"translate(-50%)"}
    >
      <Flex
        gap={4}
        flexDirection={{
          base: "column",
          md: "row",
        }}
        maxW={{
          sm: "400px",
          md: "full",
        }}
        mx={"auto"}
      >
        <Flex
          flex={30}
          gap={2}
          flexDirection={"column"}
          maxW={{
            sm: "250px",
            md: "full",
          }}
          mx={"auto"}
        >
          <Text
            fontWeight={700}
            color={useColorModeValue("gray.600", "gray.400")}
          >
            Your Conversations
          </Text>
          <Button
            size="xs"
            onClick={async () => {
              const title = prompt("Group name");
              if (!title) return;
              const names = prompt(
                "At least two usernames separated by commas",
              );
              if (!names) return;
              try {
                const people = await Promise.all(
                  names
                    .split(",")
                    .map((n) =>
                      api("users/profile/" + encodeURIComponent(n.trim())),
                    ),
                );
                const row = await api("messages/groups", "POST", {
                  title,
                  members: people.map((p) => p._id),
                });
                setConversations((old) => [
                  { ...row, participants: people },
                  ...old,
                ]);
              } catch (e) {
                showToast("Error", e.message, "error");
              }
            }}
          >
            New group
          </Button>

          <Input
            type="search"
            aria-label="Search people"
            placeholder="Name or @username"
            maxLength={80}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
          {term && (
            <Box maxH="260px" overflowY="auto">
              <Results
                key={path}
                path={path}
                exclude={currentUser._id}
                empty="No users found."
                onPick={(recipient) =>
                  navigate("/chat", { state: { recipient }, replace: true })
                }
              />
            </Box>
          )}
          {loadingConversations &&
            [0, 1, 2, 3, 4].map((_, i) => (
              <Flex
                key={i}
                gap={4}
                alignItems={"center"}
                p={"1"}
                borderRadius={"md"}
              >
                <Box>
                  <SkeletonCircle size={"10"} />
                </Box>
                <Flex w={"full"} flexDirection={"column"} gap={3}>
                  <Skeleton h={"10px"} w={"80px"} />
                  <Skeleton h={"8px"} w={"90%"} />
                </Flex>
              </Flex>
            ))}

          {!loadingConversations &&
            conversations.map((conversation) => (
              <Conversation
                key={conversation._id}
                isOnline={onlineUsers.includes(
                  conversation.participants[0]._id,
                )}
                conversation={conversation}
              />
            ))}
        </Flex>
        {!selectedConversation._id && (
          <Flex
            flex={70}
            borderRadius={"md"}
            p={2}
            flexDir={"column"}
            alignItems={"center"}
            justifyContent={"center"}
            height={"400px"}
          >
            <GiConversation size={100} />
            <Text fontSize={20}>Select a Conversation to start messaging</Text>
          </Flex>
        )}
        {selectedConversation._id && (
          <MessageContainer key={selectedConversation._id} />
        )}
      </Flex>
    </Box>
  );
};

export default ChatPage;
