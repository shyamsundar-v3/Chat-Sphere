import { useEffect, useState } from "react";
import { Button, Flex, Select, Input, Link } from "@chakra-ui/react";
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
        <Flex gap={2} wrap="wrap" mb={4}>
          Suggested{" "}
          {people.slice(0, 4).map((p) => (
            <Link key={p._id} href={"/" + p.username}>
              @{p.username}
            </Link>
          ))}
        </Flex>
      )}
      <Timeline key={url} url={url} />
    </>
  );
}
