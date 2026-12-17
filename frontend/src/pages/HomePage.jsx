import { useEffect, useState } from "react";
import {
  Avatar,
  Box,
  Button,
  Flex,
  Select,
  Input,
  Link,
  Text,
} from "@chakra-ui/react";
import { Link as RouterLink } from "react-router-dom";
import MessageLink from "../components/MessageLink";
import Timeline from "../components/Timeline";
import CreatePost from "../components/CreatePost";
import { api } from "../api";
export default function HomePage() {
  const [mode, setMode] = useState("chronological"),
    [search, setSearch] = useState(""),
    [term, setTerm] = useState("");
  const [tags, setTags] = useState([]),
    [people, setPeople] = useState([]);
  useEffect(() => {
    api("trending")
      .then(setTags)
      .catch(() => {});
    api("users/recommendations")
      .then(setPeople)
      .catch(() => {});
  }, []);
  const url = term
    ? "discover?search=" + encodeURIComponent(term)
    : mode === "stories"
      ? "discover?stories=1"
      : mode === "trending"
        ? "discover?rank=engagement"
        : "posts/feed?rank=" + mode;
  return (
    <>
      <CreatePost />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setTerm(search.trim());
        }}
      >
        <Flex gap={2}>
          <Select
            maxW="42%"
            aria-label="Feed order"
            value={mode}
            onChange={(e) => {
              setMode(e.target.value);
              setSearch("");
              setTerm("");
            }}
          >
            <option value="chronological">Latest</option>
            <option value="engagement">Top following</option>
            <option value="trending">Trending</option>
            <option value="stories">Stories</option>
          </Select>
          <Input
            placeholder="Posts or #tags"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Button type="submit">Search</Button>
        </Flex>
      </form>
      <Flex wrap="wrap" gap={2} my={3}>
        {tags.map((t) => (
          <Button
            key={t._id}
            size="xs"
            onClick={() => {
              setSearch("#" + t._id);
              setTerm("#" + t._id);
            }}
          >
            #{t._id}
          </Button>
        ))}
      </Flex>
      {!!people.length && (
        <Box as="section" mb={5}>
          <Text as="h2" fontWeight="bold" mb={2}>
            Suggested friends
          </Text>
          <Flex gap={3} overflowX="auto" pb={2}>
            {people.map((p) => (
              <Flex
                key={p._id}
                align="center"
                gap={1}
                borderWidth="1px"
                borderRadius="xl"
                p={3}
                flex="0 0 238px"
              >
                <Link
                  as={RouterLink}
                  to={"/" + p.username}
                  display="flex"
                  alignItems="center"
                  gap={2}
                  minW={0}
                  flex={1}
                >
                  <Avatar size="sm" name={p.name} src={p.profilePic} />
                  <Box minW={0}>
                    <Text fontSize="sm" fontWeight="semibold" noOfLines={1}>
                      {p.name}
                    </Text>
                    <Text fontSize="xs" opacity={0.75} noOfLines={1}>
                      @{p.username}
                    </Text>
                  </Box>
                </Link>
                <MessageLink person={p} />
              </Flex>
            ))}
          </Flex>
        </Box>
      )}
      <Timeline key={url} url={url} />
    </>
  );
}
