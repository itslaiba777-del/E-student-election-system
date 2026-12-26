'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function CandidateRegisterRedirect() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/');
  }, [router]);

  return (
    <div className="text-center py-12 text-xs text-[#717a6d]">
      Redirecting to Unified Registration Portal...
    </div>
  );
}
