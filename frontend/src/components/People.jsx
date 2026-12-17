import { useEffect, useRef, useState } from "react";
import {
  Avatar,
  Box,
  Button,
  Flex,
  Input,
  Link,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalHeader,
  ModalOverlay,
  Spinner,
  Text,
  useDisclosure,
} from "@chakra-ui/react";
import { FiSearch, FiLock } from "react-icons/fi";
import { Link as RouterLink } from "react-router-dom";
import { api } from "../api";

export function Results({ path, close, empty, onPick, exclude }) {
  const [items, setItems] = useState([]);
  const [cursor, setCursor] = useState("");
  const [next, setNext] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const timer = setTimeout(
      () => {
        api(path + (cursor ? "&cursor=" + cursor : ""))
          .then((page) => {
            if (!active) return;
            setItems((prev) => [
              ...prev,
              ...page.items.filter((p) => p._id !== exclude),
            ]);
            setNext(page.next);
          })
          .catch((e) => {
            if (active) setError(e.message);
          })
          .finally(() => {
            if (active) setLoading(false);
          });
      },
      path.startsWith("users/search") && !cursor ? 250 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [path, cursor, attempt, exclude]);
  return (
    <Box aria-live="polite" py={3}>
      {items.map((person) => (
        <Link
          key={person._id}
          as={onPick ? "button" : RouterLink}
          to={onPick ? undefined : "/" + person.username}
          onClick={onPick ? () => onPick(person) : close}
          w="full"
          textAlign="left"
          display="block"
          py={3}
        >
          <Flex gap={3} align="center">
            <Avatar name={person.name} src={person.profilePic} size="sm" />
            <Box minW={0} flex={1}>
              <Text fontWeight="semibold" noOfLines={1}>
                {person.name}
              </Text>
              <Text fontSize="sm" opacity={0.75} noOfLines={1}>
                @{person.username}
              </Text>
            </Box>
            {person.privateAccount && <FiLock aria-label="Private account" />}
          </Flex>
        </Link>
      ))}
      {loading ? (
        <Spinner size="sm" my={4} />
      ) : error ? (
        <Box role="alert">
          {error}{" "}
          <Button size="xs" onClick={() => retry((a) => a + 1)}>
            Retry
          </Button>
        </Box>
      ) : next ? (
        <Button w="full" onClick={() => setCursor(next)}>
          Load more
        </Button>
      ) : (
        !items.length && (
          <Text py={4} opacity={0.75}>
            {empty}
          </Text>
        )
      )}
    </Box>
  );
}

export default function People({ user, count, signedIn, approved }) {
  const { isOpen, onOpen, onClose } = useDisclosure();
  const [kind, setKind] = useState("followers");
  const [query, setQuery] = useState("");
  const input = useRef(null);
  const term = query.trim().replace(/^@/, "");
  const path = user
    ? "users/" + user._id + "/connections/" + kind + "?limit=20"
    : "users/search?q=" + encodeURIComponent(term);
  const restricted = user?.privateAccount && !approved;
  const counts = user && { followers: count, following: user.followingCount };
  const buttons = (tabs) => (
    <Flex gap={1}>
      {Object.entries(counts).map(([label, value]) => (
        <Button
          key={label}
          variant={tabs && kind === label ? "solid" : "ghost"}
          size="sm"
          px={2}
          aria-pressed={tabs ? kind === label : undefined}
          onClick={() => {
            setKind(label);
            onOpen();
          }}
        >
          <Text as="span" fontWeight="bold" mr={1}>
            {value ?? 0}
          </Text>
          {label === "followers" ? "Followers" : "Following"}
        </Button>
      ))}
    </Flex>
  );
  return (
    <>
      {user ? (
        buttons(false)
      ) : (
        <Button
          size="sm"
          px={2}
          aria-label="Search users"
          title="Search users"
          onClick={onOpen}
        >
          <FiSearch size={18} />
          <Text as="span" display={{ base: "none", sm: "inline" }} ml={2}>
            Search
          </Text>
        </Button>
      )}
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        initialFocusRef={user ? undefined : input}
        scrollBehavior="inside"
        isCentered
      >
        <ModalOverlay />
        <ModalContent mx={3} borderRadius="2xl">
          <ModalHeader>
            {user ? "@" + user.username : "Search users"}
          </ModalHeader>
          <ModalCloseButton />
          <ModalBody pb={5}>
            {user ? (
              buttons(true)
            ) : (
              <Input
                ref={input}
                type="search"
                value={query}
                aria-label="Name or username"
                placeholder="Name or @username"
                maxLength={80}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            {user && !signedIn ? (
              <Link
                as={RouterLink}
                to="/auth"
                onClick={onClose}
                display="block"
                mt={4}
              >
                Sign in to view connections
              </Link>
            ) : restricted ? (
              <Text mt={4}>
                Follow this private account to see connections.
              </Text>
            ) : (
              (user || term) && (
                <Results
                  key={path}
                  path={path}
                  close={onClose}
                  empty={
                    !user
                      ? "No users found."
                      : kind === "followers"
                        ? "No followers yet."
                        : "Not following anyone yet."
                  }
                />
              )
            )}
          </ModalBody>
        </ModalContent>
      </Modal>
    </>
  );
}
