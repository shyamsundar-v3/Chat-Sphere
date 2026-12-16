import {useState} from 'react'
import useShowToast from './useShowToast';

const usePreviewImg = (allowVideo=false) => {
	const [imgUrl,setImgUrl] = useState(null);
	const showToast = useShowToast()
	const handleImageChange = (e) => {
		const file = e.target.files[0];
		if( file && ((/^image\/(png|jpeg|webp)$/.test(file.type)&&file.size<=5242880)||(allowVideo&&/^video\/(mp4|webm|quicktime)$/.test(file.type)&&file.size<=26214400))){
			const reader = new FileReader();

			reader.onloadend = () => {
               setImgUrl(reader.result);
			}
			reader.readAsDataURL(file);
		}
		else{
			showToast("Invalid file type", "Use JPEG, PNG or WebP up to 5 MB, or post a video up to 25 MB", "error")
			setImgUrl(null);
		}
	};
  return {handleImageChange,imgUrl,setImgUrl};
};

export default usePreviewImg
