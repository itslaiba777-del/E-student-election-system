'use client';
import { useState, useEffect } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import StudentSidebar from '../../../components/StudentSidebar';
import { electionAPI, SERVER_BASE_URL } from '../../../lib/api';
import {
  Trophy,
  BarChart3,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  ChevronLeft,
  Crown,
} from 'lucide-react';

const resolveMediaUrl = (url) => {
  if (!url || typeof url !== 'string') return null;
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:')) return url;
  return `${SERVER_BASE_URL}${url.startsWith('/') ? '' : '/'}${url}`;
};

export default function ElectionResultsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const electionId = searchParams.get('election_id');

  const [resultsData, setResultsData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);

  useEffect(() => {
    const userStr = localStorage.getItem('user');
    if (userStr) {
      try {
        setCurrentUser(JSON.parse(userStr));
      } catch (e) {}
    }
    if (!electionId) {
      setError('No election selected. Please open results from your dashboard.');
      setLoading(false);
      return;
    }
    fetchResults();
  }, [electionId]);

  const fetchResults = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await electionAPI.getResults(electionId);
      setResultsData(res.data);
    } catch (err) {
      const errMsg = err.response?.data?.message || 'Results are hidden or voting is still active.';
      setError(errMsg);
    } finally {
      setLoading(false);
    }
  };

  // Uses server-verified candidate ID comparison (prevents name-collision false banners)
  const isUserWinner = Boolean(resultsData?.is_current_user_winner);
  const isTie = Boolean(resultsData?.is_tie);

  return (
    <div className="bg-[#faf9f5] min-h-screen text-[#1b1c1a] font-sans flex flex-col md:flex-row">
      <StudentSidebar />

      <main className="flex-1 p-6 md:p-8 space-y-6 max-w-5xl overflow-x-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#c0c9bb] pb-6">
          <div>
            <button
              onClick={() => router.push('/student/dashboard')}
              className="inline-flex items-center space-x-1.5 text-xs text-[#00450d] font-bold hover:underline mb-2"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Back to Dashboard</span>
            </button>
            <h1 className="text-2xl md:text-3xl font-extrabold text-[#1b1c1a]">
              {resultsData?.election?.title || 'Official Election Results'}
            </h1>
            <p className="text-xs text-[#717a6d]">
              Verified final vote counts and winner announcements.
            </p>
          </div>

          {resultsData && (
            <span className="px-3 py-1 bg-[#00450d] text-white text-xs font-bold rounded-full uppercase tracking-wider flex items-center space-x-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#a0f399]" />
              <span>ELECTION CLOSED & VERIFIED</span>
            </span>
          )}
        </div>

        {loading ? (
          <div className="p-12 text-center text-xs text-[#717a6d]">Loading verified election results...</div>
        ) : error ? (
          <div className="bg-[#ffdad6] border border-[#ffb4ab] text-[#410002] p-6 rounded-2xl space-y-2">
            <div className="flex items-center space-x-2 font-bold text-sm">
              <AlertCircle className="w-5 h-5 text-[#ba1a1a]" />
              <span>Results Unavailable</span>
            </div>
            <p className="text-xs">{error}</p>
          </div>
        ) : (
          <div className="space-y-8">
            {isTie && (
              <div className="bg-amber-50 border-2 border-amber-300 text-amber-900 rounded-2xl p-6 space-y-1">
                <span className="text-[10px] font-extrabold bg-amber-200 px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                  TIE RESULT
                </span>
                <h2 className="text-lg font-extrabold">
                  Top candidates are tied with {(resultsData.winners?.[0]?.vote_count) ?? 0} votes each
                </h2>
                <p className="text-xs">
                  Tied candidates: {(resultsData.winners || []).map((w) => w.candidate_name).join(', ')}.
                </p>
              </div>
            )}

            {isUserWinner && !isTie && resultsData.winner && (
              <div className="bg-gradient-to-r from-[#00450d] via-[#006017] to-[#1b6d24] text-white p-8 rounded-3xl shadow-xl relative overflow-hidden space-y-4 border-2 border-[#a0f399]">
                <div className="absolute top-0 right-0 p-4 opacity-10">
                  <Trophy className="w-64 h-64 text-white" />
                </div>

                <div className="relative z-10 space-y-2">
                  <div className="inline-flex items-center space-x-2 bg-[#a0f399] text-[#005312] px-3.5 py-1 rounded-full text-xs font-black uppercase tracking-wider shadow-sm">
                    <Sparkles className="w-4 h-4" />
                    <span>WINNER ANNOUNCEMENT</span>
                  </div>
                  <h2 className="text-2xl md:text-4xl font-extrabold tracking-tight">
                    Congratulations, {currentUser?.full_name || resultsData.winner.candidate_name}! You Won!
                  </h2>
                  <p className="text-xs md:text-sm text-[#acf4a4] max-w-2xl leading-relaxed">
                    You secured the highest number of votes in{' '}
                    <span className="font-bold text-white">{resultsData.election?.title}</span> with a margin of{' '}
                    <span className="font-bold text-white">{resultsData.victory_margin} votes</span>.
                  </p>
                </div>

                <div className="relative z-10 pt-4 border-t border-white/20 grid grid-cols-3 gap-4 text-center max-w-md">
                  <div className="bg-white/10 p-3 rounded-2xl">
                    <span className="text-[10px] text-[#acf4a4] font-bold uppercase">Your Votes</span>
                    <p className="text-xl font-black text-white">{resultsData.winner.vote_count}</p>
                  </div>
                  <div className="bg-white/10 p-3 rounded-2xl">
                    <span className="text-[10px] text-[#acf4a4] font-bold uppercase">Vote Share</span>
                    <p className="text-xl font-black text-white">{resultsData.winner.percentage}%</p>
                  </div>
                  <div className="bg-white/10 p-3 rounded-2xl">
                    <span className="text-[10px] text-[#acf4a4] font-bold uppercase">Lead Margin</span>
                    <p className="text-xl font-black text-white">+{resultsData.victory_margin}</p>
                  </div>
                </div>
              </div>
            )}

            {resultsData.winner && !isUserWinner && !isTie && (
              <div className="bg-white border-2 border-[#a0f399] rounded-2xl p-6 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
                <div className="flex items-center space-x-4">
                  <div className="w-16 h-16 rounded-full bg-[#a0f399] text-[#005312] flex items-center justify-center shrink-0 shadow-md">
                    <Crown className="w-9 h-9" />
                  </div>
                  <div>
                    <span className="text-[10px] font-extrabold text-[#005312] bg-[#a0f399] px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                      ELECTION WINNER
                    </span>
                    <h2 className="text-xl font-black text-[#1b1c1a] mt-1">
                      {resultsData.winner.candidate_name}
                    </h2>
                    <p className="text-xs text-[#717a6d]">
                      {resultsData.winner.party || 'No party specified'} • {resultsData.winner.vote_count} Votes ({resultsData.winner.percentage}%)
                    </p>
                  </div>
                </div>

                <div className="flex items-center space-x-4 bg-[#faf9f5] p-4 rounded-xl border border-[#c0c9bb]/60 text-center">
                  <div>
                    <span className="text-[10px] text-[#717a6d] font-bold uppercase">Total Cast</span>
                    <p className="text-base font-extrabold text-[#1b1c1a]">{resultsData.total_votes_cast}</p>
                  </div>
                  <div className="w-px h-8 bg-[#c0c9bb]" />
                  <div>
                    <span className="text-[10px] text-[#717a6d] font-bold uppercase">Winning Margin</span>
                    <p className="text-base font-extrabold text-[#005312]">+{resultsData.victory_margin} votes</p>
                  </div>
                </div>
              </div>
            )}

            <div className="bg-white border border-[#c0c9bb] rounded-2xl p-6 shadow-sm space-y-4">
              <h3 className="text-sm font-bold text-[#1b1c1a] uppercase tracking-wider flex items-center space-x-2">
                <BarChart3 className="w-4 h-4 text-[#00450d]" />
                <span>Candidate Votes & Standings</span>
              </h3>

              {(resultsData.results || []).length === 0 ? (
                <p className="text-xs text-[#717a6d]">No approved candidates recorded for this election.</p>
              ) : (
                <div className="space-y-4">
                  {resultsData.results.map((cand, idx) => {
                    const photoUrl = resolveMediaUrl(cand.photo_url);
                    const displayName = cand.candidate_name || 'Candidate';
                    return (
                      <div
                        key={cand.candidate_id}
                        className={`p-4 rounded-xl border transition-all ${
                          cand.is_winner
                            ? 'border-[#a0f399] bg-[#e8f5e9]/40'
                            : 'border-[#c0c9bb]/60 bg-white'
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-center space-x-3">
                            <div className="w-8 h-8 rounded-full bg-[#f4f4f0] border border-[#c0c9bb] flex items-center justify-center font-extrabold text-xs text-[#1b1c1a] shrink-0">
                              #{idx + 1}
                            </div>

                            {photoUrl ? (
                              <img
                                src={photoUrl}
                                alt={displayName}
                                className="w-10 h-10 rounded-full object-cover border border-[#c0c9bb]"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-full bg-[#e9e8e4] text-[#717a6d] flex items-center justify-center font-bold text-xs">
                                {displayName.charAt(0).toUpperCase()}
                              </div>
                            )}

                            <div>
                              <div className="flex items-center space-x-2">
                                <h4 className="text-sm font-bold text-[#1b1c1a]">{displayName}</h4>
                                {cand.is_winner && (
                                  <span className="px-2 py-0.5 bg-[#a0f399] text-[#005312] text-[9px] font-black rounded-full uppercase">
                                    {isTie ? 'TIED' : 'WON'}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-[#717a6d]">{cand.party || 'No party specified'}</p>
                            </div>
                          </div>

                          <div className="flex items-center space-x-4 sm:justify-end">
                            <div className="text-right">
                              <span className="text-xs font-extrabold text-[#1b1c1a]">{cand.vote_count} votes</span>
                              <p className="text-[10px] text-[#717a6d]">{cand.percentage}% share</p>
                            </div>

                            <div className="w-24 h-2 bg-[#e9e8e4] rounded-full overflow-hidden">
                              <div
                                className={`h-full ${cand.is_winner ? 'bg-[#00450d]' : 'bg-[#717a6d]'}`}
                                style={{ width: `${cand.percentage}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
