"use client";

import React, { useState, useEffect } from "react";
import { FiHeart } from "react-icons/fi";
import SafeLottie from "@/components/ui/SafeLottie";
import { toggleLike } from "@/actions/like";
import { getDeviceId } from "@/utils/identity";
import { createClient } from "@/utils/supabase/client";

export default function LikeButton({ 
  initialLikes, 
  id, 
  table, 
  label, 
  size = 16 
}: { 
  initialLikes: number; 
  id: string; 
  table: 'berita' | 'articles'; 
  label?: string; 
  size?: number; 
}) {
  const [liked, setLiked] = useState(false);
  const [likesCount, setLikesCount] = useState(initialLikes);
  const [isLiking, setIsLiking] = useState(false);

  useEffect(() => {
    setLikesCount(initialLikes);
  }, [initialLikes]);

  // Cek apakah item sudah pernah di-like oleh user / device ini
  useEffect(() => {
    let isMounted = true;
    async function checkLiked() {
      try {
        const supabase = createClient();
        const { data: { user } } = await supabase.auth.getUser();
        const userId = user?.id || null;
        const deviceId = getDeviceId();

        const rpcName = table === 'articles' ? 'check_article_liked' : 'check_berita_liked';
        const paramObj = table === 'articles'
          ? { p_article_id: id, p_device_id: deviceId, p_user_id: userId }
          : { p_berita_id: id, p_device_id: deviceId, p_user_id: userId };

        const { data: isLiked } = await supabase.rpc(rpcName, paramObj);
        if (isMounted && typeof isLiked === 'boolean') {
          setLiked(isLiked);
        }
      } catch {
        // Abaikan jika RPC offline / belum ada
      }
    }
    checkLiked();
    return () => { isMounted = false; };
  }, [id, table]);

  const handleLike = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isLiking) return;

    setIsLiking(true);
    const prevLiked = liked;
    const prevCount = likesCount;
    const newLikedState = !prevLiked;
    setLiked(newLikedState);
    setLikesCount(newLikedState ? prevCount + 1 : Math.max(0, prevCount - 1));

    try {
      const deviceId = getDeviceId();
      const actualLiked = await toggleLike(table, id, newLikedState, deviceId);
      setLiked(actualLiked);
      if (actualLiked !== newLikedState) {
        setLikesCount(prevCount);
      }
    } catch (err) {
      console.error("[LikeButton] toggleLike error:", err);
      // rollback jika error
      setLiked(prevLiked);
      setLikesCount(prevCount);
    } finally {
      setIsLiking(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleLike}
      disabled={isLiking}
      aria-pressed={liked}
      aria-label={liked ? `Batal suka (${likesCount})` : `Suka (${likesCount})`}
      className={`inline-flex items-center gap-1 cursor-pointer transition-colors ${liked ? "text-red-500" : "hover:text-red-300"}`}
    >
      <span className="inline-flex items-center justify-center shrink-0" style={{ width: size + 8, height: size + 8, marginLeft: -4, marginRight: -2 }}>
        {liked ? (
          <SafeLottie src="/animations/Heart Animated.lottie" autoplay loop={false} className="w-full h-full" />
        ) : (
          <FiHeart size={size} aria-hidden="true" />
        )}
      </span>
      {likesCount} {label && label}
    </button>
  );
}
