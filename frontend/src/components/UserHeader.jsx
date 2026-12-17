import { request as fetch } from "../api";
import { Text, Flex, Box, VStack, Link } from "@chakra-ui/layout";
import { Avatar } from "@chakra-ui/avatar";
import { Button } from "@chakra-ui/react";
import People from "./People";
import MessageLink from "./MessageLink";
import { CgMoreO } from "react-icons/cg";
import { Portal } from "@chakra-ui/portal";
import useShowToast from "../hooks/useShowToast";
import { useRecoilValue } from "recoil";
import userAtom from "../atoms/userAtom";
import { Link as RouterLink } from "react-router-dom";
import { Menu, MenuButton, MenuItem, MenuList } from "@chakra-ui/menu";
import { useState } from "react";

const UserHeader = ({ user }) => {
  const ShowToast = useShowToast();
  const [updating, setUpdating] = useState(false);
  const currentUser = useRecoilValue(userAtom);
  const [following, setFollowing] = useState(user.following);
  const [pending, setPending] = useState(user.pending);
  const [count, setCount] = useState(user.followerCount);

  const copyURL = () => {
    const currentURL = window.location.href;
    navigator.clipboard.writeText(currentURL).then(() => {
      ShowToast("Copied", "Profile link copied", "success");
    });
  };

  const handleFollowUnfollow = async () => {
    if (!currentUser) {
      ShowToast("Error", "Please login to follow", "error");
      return;
    }
    if (updating) return;
    setUpdating(true);
    try {
      const res = await fetch(`/api/users/follow/${user._id}`, {
        method: following ? "DELETE" : "PUT",
        headers: {
          "Content-Type": "application/json",
        },
      });
      const data = await res.json();
      if (data.error) {
        ShowToast("Error", data.error, "error");
        return;
      }
      setCount(data.followerCount);
      setFollowing(data.following);
      setPending(data.pending);
    } catch (error) {
      ShowToast("Error", error, "error");
    } finally {
      setUpdating(false);
    }
  };
  return (
    <>
      <VStack gap={4} alignItems={"start"}>
        <Flex justifyContent={"space-between"} w={"full"}>
          <Box>
            <Text fontSize={"2xl"} fontWeight={"bold"}>
              {user.name}
            </Text>
            <Flex gap={2} alignItems={"center"}>
              <Text fontSize={"sm"}>{user.username}</Text>
              <Text
                fontSize={"xs"}
                bg={"gray.dark"}
                color={"gray.light"}
                p={1}
                borderRadius={"full"}
              >
                chatsphere.net
              </Text>
            </Flex>
          </Box>
          <Box>
            {user.profilePic && (
              <Avatar
                name={user.name}
                src={user.profilePic}
                size={{
                  base: "md",
                  md: "xl",
                }}
              />
            )}
            {!user.profilePic && (
              <Avatar
                name={user.name}

                size={{
                  base: "md",
                  md: "xl",
                }}
              />
            )}
          </Box>
        </Flex>
        <Text>{user.bio}</Text>
        {currentUser?._id === user._id && (
          <Link as={RouterLink} to="/update">
            <Button size={"sm"}>Update Profile</Button>
          </Link>
        )}

        {currentUser?._id !== user._id && (
          <Flex gap={2}>
            <Button
              size={"sm"}
              onClick={handleFollowUnfollow}
              isLoading={updating}
            >
              {pending ? "Requested" : following ? "Unfollow" : "follow"}
            </Button>
            {currentUser && <MessageLink person={user} label />}
          </Flex>
        )}

        <Flex w={"full"} justifyContent={"space-between"}>
          <People
            user={user}
            count={count}
            signedIn={!!currentUser}
            approved={currentUser?._id === user._id || (following && !pending)}
          />
          <Flex>
            <Box className="icon-container">
              <Menu>
                <MenuButton>
                  <CgMoreO size={24} cursor={"pointer"} />
                </MenuButton>
                <Portal>
                  <MenuList bg={"gray.dark"}>
                    <MenuItem bg={"gray.dark"} onClick={copyURL}>
                      Copy Link
                    </MenuItem>
                  </MenuList>
                </Portal>
              </Menu>
            </Box>
          </Flex>
        </Flex>

        <Text fontWeight="bold" borderBottomWidth="1px" w="full" py={2}>
          Posts
        </Text>
      </VStack>
    </>
  );
};
export default UserHeader;
