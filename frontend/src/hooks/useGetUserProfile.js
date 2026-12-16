import {request as fetch} from '../api';
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import useShowToast from "./useShowToast";

const useGetUserProfile = () => {
	const [user, setUser] = useState(null);
	const [loading, setLoading] = useState(true);
	const { username } = useParams();
	const showToast = useShowToast();

	useEffect(() => {
		let active=true;setUser(null);setLoading(true);const getUser = async () => {
			try {
				const res = await fetch(`/api/users/profile/${username}`);
				const data = await res.json();
				if (data.error) {
					showToast("Error", data.error, "error");
					return;
				}
				if(active)setUser(data);
			} catch (error) {
				showToast("Error", error.message, "error");
			} finally {
				if(active)setLoading(false);
			}
		};
		getUser();return()=>{active=false}
	}, [username, showToast]);

	return { loading, user };
};

export default useGetUserProfile;
