import {request as fetch} from '../api';
import { Text,Flex,Box,VStack,Link } from "@chakra-ui/layout";
import { Avatar } from "@chakra-ui/avatar";
import { Button } from "@chakra-ui/react";
import { BsInstagram } from "react-icons/bs";
import { CgMoreO } from "react-icons/cg";
import { Portal } from "@chakra-ui/portal"
import useShowToast from "../hooks/useShowToast";
import { useRecoilValue } from "recoil";
import userAtom from "../atoms/userAtom";
import { Link as RouterLink } from "react-router-dom";
import { Menu, MenuButton, MenuItem, MenuList } from "@chakra-ui/menu";
import { useState } from 'react';

const UserHeader = ({user}) => {
    const ShowToast = useShowToast()
    const [updating,setUpdating] = useState(false);
    const currentUser = useRecoilValue(userAtom);
    const [following,setFollowing] = useState(user.following);
    const [pending,setPending]=useState(user.pending); const [count,setCount]=useState(user.followerCount)

    const copyURL = () => {
        const currentURL = window.location.href;
        navigator.clipboard.writeText(currentURL).then(()=>{
         ShowToast("Copied","Profile link copied","success")
        });
    };

    const handleFollowUnfollow = async () => {
        if(!currentUser){
            ShowToast("Error","Please login to follow","error");
            return;
        }
        if(updating) return;
        setUpdating(true);
        try {
            const res = await fetch(`/api/users/follow/${user._id}`,{
                method: following?"DELETE":"PUT",
                headers: {
                "Content-Type": "application/json",
            },
                });
                const data = await res.json();
                if(data.error){
                    ShowToast("Error",data.error,"error");
                    return;
                }
                setCount(c=>c+(data.pending||pending?0:data.following?1:-1));setFollowing(data.following);setPending(data.pending)

        } catch (error) {
            ShowToast("Error",error,"error");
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
            <Text fontSize={"xs"}
            bg={"gray.dark"} color={"gray.light"} p={1} borderRadius={"full"}>
                chatsphere.net</Text>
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
					}} />
					)}
		{!user.profilePic && (
			<Avatar
				name={user.name}
				src='https://bit.ly/broken-link'
				size={{
				base: "md",
				md: "xl",
				}}/>
			)}
        </Box>

    </Flex>
    <Text>{user.bio}</Text>
    {currentUser?._id === user._id && (
				<Link as={RouterLink} to='/update'>
					<Button size={"sm"}>Update Profile</Button>
				</Link>
			)}

    {currentUser?._id !== user._id && (
				
					<Button size={"sm"} onClick={handleFollowUnfollow} isLoading={updating}>
                        {pending?"Requested":following ? "Unfollow" : "follow"}
                    </Button>
				
			)}
			
    <Flex w={"full"} justifyContent={"space-between"}>
        <Flex gap={2} alignItems={"center"}>
            <Text color={"gray.light"}>{count} followers</Text>
            <Box w="1" h="1" bg={"gray.light"} borderRadius={"full"}></Box>
            <Link color={"gray.link"}>instagram.com</Link>
        </Flex>
        <Flex>
            <Box className="icon-container">
                <BsInstagram size={24} cursor={"pointer"}/>
            </Box>
            <Box className="icon-container">
                <Menu>
                    <MenuButton>
                      <CgMoreO size={24} cursor={"pointer"}/>
                    </MenuButton>
                    <Portal>
                        <MenuList bg={"gray.dark"}>
                            <MenuItem bg={"gray.dark"} onClick={copyURL}>Copy Link</MenuItem>
                        </MenuList>
                    </Portal>
                </Menu>
            </Box>
        </Flex>
    </Flex>

    <Flex w={"full"}>
        <Flex flex={1} borderBottom={"1.5px solid white"} justifyContent={"center"} pb="3" cursor={"pointer"}>
            <Text fontWeight={"bold"}>chatsphere</Text>
        </Flex>
        <Flex flex={1} borderBottom={"1px solid gary"} color={"gray.light"} justifyContent={"center"} pb="3" cursor={"pointer"}>
            <Text fontWeight={"bold"}>Replies</Text>
        </Flex>
    </Flex>
  </VStack>

  </>
  );
};

export default UserHeader;


