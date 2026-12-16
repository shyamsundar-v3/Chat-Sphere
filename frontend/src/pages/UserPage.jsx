import UserHeader from "../components/UserHeader";
import Timeline from "../components/Timeline";
import useGetUserProfile from "../hooks/useGetUserProfile";
import { Spinner, Button } from "@chakra-ui/react";
import { useRecoilValue } from "recoil";
import userAtom from "../atoms/userAtom";
import { api } from "../api";
import useShowToast from "../hooks/useShowToast";
export default function UserPage() {
  const { user, loading } = useGetUserProfile();
  const me = useRecoilValue(userAtom),
    toast = useShowToast();
  if (loading) return <Spinner />;
  if (!user) return <p>User unavailable</p>;
  const url = "posts/user/" + user.username + "?limit=20";
  return (
    <>
      <UserHeader key={user._id} user={user} />
      {me &&
        me._id !== user._id &&
        ["mute", "block"].map((kind) => (
          <Button
            size="xs"
            key={kind}
            onClick={() =>
              api("users/filter/" + kind + "/" + user._id, "PUT")
                .then(() => toast("Updated", kind + " enabled", "success"))
                .catch((e) => toast("Error", e.message, "error"))
            }
          >
            {kind}
          </Button>
        ))}
      {me?._id === user._id && (
        <Button
          size="xs"
          onClick={() =>
            api("users/analytics").then((stats) =>
              toast(
                "Your activity",
                Object.entries(stats)
                  .map(
                    ([k, v]) => k.toLowerCase().replaceAll("_", " ") + ": " + v,
                  )
                  .join(", ") || "No activity yet",
                "info",
              ),
            )
          }
        >
          My activity
        </Button>
      )}
      <Timeline key={url} url={url} />
    </>
  );
}
