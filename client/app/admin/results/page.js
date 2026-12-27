'use client';
import { useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { electionAPI } from '../../../lib/api';
import AccessRestricted from '../../../components/AccessRestricted';
import {
  LayoutDashboard,
  UserPlus,
  ShieldCheck,
  Calendar,
  BarChart,
  LogOut,
  Trophy,
  Star,
  Upload,
  Lock,
  CheckCircle2,
  Info,
  Check,
  Shield,
  ArrowRight,
  AlertCircle,
} from 'lucide-react';

export default function AdminResultsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const electionId = searchParams.get('id') || searchParams.get('election_id');

  const [adminPermissions, setAdminPermissions] = useState([
    'view_results',
    'can_submit_results',
  ]);
  const [hasPermission, setHasPermission] = useState(true);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('restricted') === 'true') {
        setHasPermission(false);
      }
      const userStr = localStorage.getItem('user');
      if (userStr) {
        try {
          const parsed = JSON.parse(userStr);
          if (parsed?.permissions) {
            const perms = [];
            if (parsed.permissions.can_view_results !== false) perms.push('view_results');
            if (parsed.permissions.can_submit_results) perms.push('can_submit_results');
            setAdminPermissions(perms);
          }
        } catch {}
      }
    }
  }, []);

  const [loading, setLoading] = useState(true);
  const [isLocked, setIsLocked] = useState(false);
  const [error, setError] = useState(null);
  const [submitError, setSubmitError] = useState(null);
  const [resultsData, setResultsData] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    fetchResults();
  }, [electionId]);

  const fetchResults = async () => {
    setLoading(true);
    setError(null);
    setIsLocked(false);

    try {
      let targetId = electionId;
      if (!targetId) {
        const listRes = await electionAPI.getAll();
        const all = listRes.data?.elections || [];
        const closed = all.find((e) => (e.calculated_status || e.status) === 'closed');
        targetId = (closed || all[0])?.id;
      }

      if (!targetId) {
        setError('No elections found in the database yet.');
        setLoading(false);
        return;
      }

      const res = await electionAPI.getResults(targetId);
      setResultsData(res.data);
    } catch (err) {
      if (err.response?.status === 403) {
        setIsLocked(true);
        setError(err.response?.data?.message || 'Election is still active. Results are strictly locked.');
      } else {
        setError(err.response?.data?.message || 'Failed to load election results from server.');
      }
    } finally {
      setLoading(false);
    }
  };

  const canSubmit = adminPermissions.includes('can_submit_results');

  const handleSubmitResults = async () => {
    const targetId = resultsData?.election?.id || electionId;
    if (!targetId) return;

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      await electionAPI.submitResults(targetId);
      setResultsData((prev) =>
        prev
          ? {
              ...prev,
              results_submitted: true,
              election: { ...prev.election, results_submitted: true },
            }
          : prev
      );
    } catch (err) {
      setSubmitError(err.response?.data?.message || 'Failed to submit official results. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLogout = () => {
    if (typeof window !== 'undefined') {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      router.push('/');
    }
  };

  const election = resultsData?.election;
  const rankings = resultsData?.rankings || resultsData?.results || [];
  const winner = resultsData?.winner || null;
  const isTie = Boolean(resultsData?.is_tie);
  const winningMargin = resultsData?.victory_margin ?? 0;
  const totalBallotsCast = resultsData?.total_votes_cast ?? 0;
  const turnoutPercent = resultsData?.voter_turnout_percent ?? 0;
  const resultsSubmitted = Boolean(resultsData?.results_submitted || election?.results_submitted);

  const sidebar = (
    <aside className="w-64 fixed left-0 top-0 hidden lg:flex flex-col bg-[#f4f4f0] border-r border-[#c0c9bb] p-6 z-50 h-screen justify-between">
      <div className="space-y-6">
        <div className="px-2">
          <span className="font-extrabold text-xl text-[#00450d] tracking-tight">Campus Vote</span>
          <p className="text-xs text-[#717a6d] font-bold uppercase tracking-wider mt-0.5">
            Department Admin
          </p>
        </div>

        <nav className="space-y-1">
          <Link
            href="/admin/dashboard"
            className="flex items-center space-x-3 px-4 py-3 text-[#41493e] hover:bg-[#e3e2df] hover:text-[#1b1c1a] rounded-xl font-bold text-xs transition-colors"
          >
            <LayoutDashboard className="w-4 h-4 text-[#717a6d]" />
            <span>Dashboard</span>
          </Link>
          <Link
            href="/admin/candidates"
            className="flex items-center space-x-3 px-4 py-3 text-[#41493e] hover:bg-[#e3e2df] hover:text-[#1b1c1a] rounded-xl font-bold text-xs transition-colors"
          >
            <UserPlus className="w-4 h-4 text-[#717a6d]" />
            <span>Candidate Applications</span>
          </Link>
          <Link
            href="/admin/students"
            className="flex items-center space-x-3 px-4 py-3 text-[#41493e] hover:bg-[#e3e2df] hover:text-[#1b1c1a] rounded-xl font-bold text-xs transition-colors"
          >
            <ShieldCheck className="w-4 h-4 text-[#717a6d]" />
            <span>Student Verification</span>
          </Link>
          <Link
            href="/admin/election-status"
            className="flex items-center space-x-3 px-4 py-3 text-[#41493e] hover:bg-[#e3e2df] hover:text-[#1b1c1a] rounded-xl font-bold text-xs transition-colors"
          >
            <Calendar className="w-4 h-4 text-[#717a6d]" />
            <span>Election Status</span>
          </Link>
          <Link
            href="/admin/results"
            className="flex items-center space-x-3 px-4 py-3 bg-[#a0f399] text-[#217128] rounded-xl font-bold text-xs shadow-xs"
          >
            <BarChart className="w-4 h-4 text-[#00450d]" />
            <span>Results Analytics</span>
          </Link>
        </nav>
      </div>

      <div className="space-y-1 pt-4 border-t border-[#c0c9bb]">
        <button
          type="button"
          onClick={handleLogout}
          className="w-full flex items-center space-x-3 px-4 py-2.5 text-[#ba1a1a] hover:bg-[#ffdad6]/40 rounded-xl font-bold text-xs transition-colors"
        >
          <LogOut className="w-4 h-4" />
          <span>Logout</span>
        </button>
      </div>
    </aside>
  );

  if (loading) {
    return (
      <div className="bg-[#faf9f5] min-h-screen text-[#1b1c1a] font-sans flex">
        {sidebar}
        <main className="lg:ml-64 flex-1 min-h-screen p-8 flex items-center justify-center text-xs text-[#717a6d]">
          Loading verified election results...
        </main>
      </div>
    );
  }

  if (isLocked) {
    return (
      <div className="bg-[#faf9f5] min-h-screen text-[#1b1c1a] font-sans flex">
        {sidebar}
        <main className="lg:ml-64 flex-1 min-h-screen p-8 flex flex-col items-center justify-center text-center space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-[#ffdad6] text-[#ba1a1a] flex items-center justify-center mx-auto">
            <Lock className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-extrabold text-[#1b1c1a]">Election Results Locked</h1>
          <p className="text-xs text-[#41493e] max-w-md leading-relaxed">
            {error || 'Real-time vote counts and candidate rankings are strictly hidden while voting is in progress.'}
          </p>
          <button
            onClick={() => router.push('/admin/election-status')}
            className="bg-[#00450d] text-white text-xs font-bold px-6 py-3 rounded-xl hover:bg-[#006017] transition-all shadow-md inline-flex items-center space-x-2"
          >
            <span>View Election Status & Countdown</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </main>
      </div>
    );
  }

  if (error || !resultsData) {
    return (
      <div className="bg-[#faf9f5] min-h-screen text-[#1b1c1a] font-sans flex">
        {sidebar}
        <main className="lg:ml-64 flex-1 min-h-screen p-8 flex flex-col items-center justify-center text-center space-y-4">
          <AlertCircle className="w-12 h-12 text-[#ba1a1a]" />
          <h1 className="text-xl font-extrabold text-[#1b1c1a]">Results Unavailable</h1>
          <p className="text-xs text-[#41493e] max-w-md">{error || 'No results available.'}</p>
        </main>
      </div>
    );
  }

  return (
    <div className="bg-[#faf9f5] min-h-screen text-[#1b1c1a] font-sans flex">
      {sidebar}

      <main className="lg:ml-64 flex-1 min-h-screen p-6 md:p-8 max-w-6xl space-y-8">
        {!hasPermission ? (
          <AccessRestricted requiredPermission="can_submit_results" />
        ) : (
          <>
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-[#c0c9bb] pb-6">
              <div className="space-y-2">
                <div className="flex items-center space-x-2">
                  <span className="px-2.5 py-0.5 bg-[#ffdad6] text-[#93000a] text-[10px] uppercase font-bold tracking-wider rounded-md">
                    Election Closed
                  </span>
                  {election?.voting_end && (
                    <span className="text-xs text-[#717a6d]">
                      Ended: {new Date(election.voting_end).toLocaleString()}
                    </span>
                  )}
                </div>
                <h1 className="text-2xl md:text-3xl font-black text-[#1b1c1a] tracking-tight">
                  {election?.title || 'Election Results'}
                </h1>
                <p className="text-xs text-[#41493e] flex items-center space-x-1">
                  <Info className="w-3.5 h-3.5 text-[#717a6d]" />
                  <span>This data comes directly from anonymous database ballots and cannot be edited.</span>
                </p>
              </div>

              <div className="flex flex-col items-start md:items-end">
                <span className="text-xs text-[#717a6d] font-bold uppercase tracking-wider">
                  Total Ballots Cast
                </span>
                <span className="text-3xl font-black text-[#00450d]">
                  {totalBallotsCast.toLocaleString()}
                </span>
              </div>
            </div>

            {submitError && (
              <div className="bg-[#ffdad6] border border-[#ba1a1a]/30 text-[#93000a] p-4 rounded-xl text-xs flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{submitError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {isTie ? (
                <div className="lg:col-span-8 bg-amber-50 border-2 border-amber-300 rounded-2xl p-6 md:p-8 space-y-2">
                  <span className="bg-amber-200 text-amber-900 px-3 py-1 rounded-full text-[11px] font-bold uppercase">
                    Tie Result
                  </span>
                  <h2 className="text-2xl font-black text-amber-950">
                    Top candidates are tied at {(resultsData.winners?.[0]?.vote_count) ?? 0} votes
                  </h2>
                  <p className="text-xs text-amber-900">
                    Tied: {(resultsData.winners || []).map((w) => w.candidate_name).join(', ')}
                  </p>
                </div>
              ) : winner ? (
                <div className="lg:col-span-8 bg-white border border-[#c0c9bb] rounded-2xl p-6 md:p-8 shadow-xs relative overflow-hidden space-y-6">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center space-y-4 sm:space-y-0 sm:space-x-6">
                    <div className="relative">
                      <div className="w-28 h-28 md:w-36 md:h-36 rounded-2xl bg-[#a0f399] border-2 border-[#00450d] flex items-center justify-center font-black text-[#00450d] text-3xl">
                        {(winner.full_name || winner.candidate_name || '?').charAt(0).toUpperCase()}
                      </div>
                      <div className="absolute -bottom-2 -right-2 bg-[#00450d] text-white w-9 h-9 rounded-full flex items-center justify-center shadow-lg border-2 border-white">
                        <Trophy className="w-4 h-4 text-[#acf4a4]" />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center space-x-2">
                        <span className="bg-[#a3f69c] text-[#005312] px-3 py-1 rounded-full text-[11px] font-bold flex items-center space-x-1">
                          <Trophy className="w-3.5 h-3.5" />
                          <span>WINNER</span>
                        </span>
                        <span className="text-xs text-[#717a6d] font-semibold">
                          {winner.percentage}% of total votes
                        </span>
                      </div>

                      <h2 className="text-2xl font-black text-[#1b1c1a]">
                        {winner.full_name || winner.candidate_name}
                      </h2>
                      <p className="text-xs text-[#41493e] font-semibold">{winner.department_name || winner.party}</p>

                      <div className="pt-2">
                        <div className="text-4xl font-black text-[#00450d] leading-none">
                          {(winner.votes ?? winner.vote_count ?? 0).toLocaleString()}
                        </div>
                        <div className="text-[11px] font-bold text-[#717a6d] uppercase tracking-wider mt-1">
                          Total Votes
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-[#c0c9bb] pt-6">
                    <div className="p-4 bg-[#f4f4f0] rounded-xl border border-[#c0c9bb]/60">
                      <p className="text-[11px] text-[#717a6d] font-bold uppercase">Winning Margin</p>
                      <p className="text-lg font-bold text-[#1b1c1a] mt-0.5">
                        Won by {winningMargin} votes
                      </p>
                    </div>
                    <div className="p-4 bg-[#f4f4f0] rounded-xl border border-[#c0c9bb]/60">
                      <p className="text-[11px] text-[#717a6d] font-bold uppercase">Ballot Privacy</p>
                      <p className="text-lg font-bold text-[#005312] mt-0.5 flex items-center space-x-1.5">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Anonymous Count</span>
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="lg:col-span-8 bg-white border border-[#c0c9bb] rounded-2xl p-6 md:p-8 text-xs text-[#717a6d] flex items-center">
                  No votes were cast in this election yet.
                </div>
              )}

              <div className="lg:col-span-4 space-y-6">
                {canSubmit && (
                  <div className="bg-[#00450d] text-white p-6 rounded-2xl shadow-md flex flex-col items-center text-center space-y-4">
                    <Upload className="w-10 h-10 text-[#acf4a4]" />
                    <div>
                      <h3 className="text-base font-extrabold">Finalize Results</h3>
                      <p className="text-xs text-[#acf4a4] mt-1 leading-relaxed">
                        Submit these official results to the SuperAdmin for global reporting.
                      </p>
                    </div>

                    <button
                      onClick={handleSubmitResults}
                      disabled={resultsSubmitted || isSubmitting}
                      className={`w-full py-3 px-4 rounded-xl font-bold text-xs transition-all shadow-md flex items-center justify-center space-x-2 ${
                        resultsSubmitted
                          ? 'bg-[#e9e8e4] text-[#717a6d] cursor-not-allowed'
                          : 'bg-white text-[#00450d] hover:bg-[#a0f399] active:scale-95'
                      }`}
                    >
                      {resultsSubmitted ? (
                        <>
                          <Check className="w-4 h-4 text-[#005312]" />
                          <span>Submitted to SuperAdmin</span>
                        </>
                      ) : isSubmitting ? (
                        'Submitting...'
                      ) : (
                        'Submit results to SuperAdmin'
                      )}
                    </button>
                  </div>
                )}

                <div className="bg-white border border-[#c0c9bb] p-5 rounded-2xl flex items-start space-x-3 shadow-xs">
                  <Shield className="w-5 h-5 text-[#00450d] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-bold text-[#1b1c1a]">Voter Turnout</p>
                    <p className="text-2xl font-black text-[#00450d] mt-1">{turnoutPercent}%</p>
                    <p className="text-[11px] text-[#717a6d]">
                      {totalBallotsCast} / {resultsData.total_eligible_voters ?? 0} registered voters
                    </p>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-12 space-y-4">
                <h3 className="text-lg font-bold text-[#1b1c1a]">Candidate Rankings</h3>
                <div className="bg-white border border-[#c0c9bb] rounded-2xl overflow-hidden shadow-xs">
                  <div className="grid grid-cols-12 gap-4 px-6 py-3.5 bg-[#f4f4f0] border-b border-[#c0c9bb] text-[11px] font-bold text-[#717a6d] uppercase tracking-wider">
                    <div className="col-span-1">Rank</div>
                    <div className="col-span-5">Candidate</div>
                    <div className="col-span-3">Party</div>
                    <div className="col-span-3 text-right">Votes</div>
                  </div>

                  <div className="divide-y divide-[#c0c9bb]">
                    {rankings.length === 0 ? (
                      <div className="p-6 text-center text-xs text-[#717a6d]">
                        No approved candidates found for this election.
                      </div>
                    ) : (
                      rankings.map((cand) => {
                        const displayName = cand.full_name || cand.candidate_name || 'Candidate';
                        const votes = cand.votes ?? cand.vote_count ?? 0;
                        return (
                          <div
                            key={cand.id || cand.candidate_id}
                            className="grid grid-cols-12 items-center gap-4 px-6 py-4 hover:bg-[#f4f4f0] transition-colors"
                          >
                            <div className="col-span-1 font-extrabold text-lg text-[#00450d]">
                              {cand.rank}
                            </div>
                            <div className="col-span-5 flex items-center space-x-3">
                              <div className="w-10 h-10 rounded-full bg-[#a0f399] border border-[#00450d] flex items-center justify-center font-bold text-[#00450d] text-xs shrink-0">
                                {displayName.charAt(0).toUpperCase()}
                              </div>
                              <div>
                                <p className="text-xs font-bold text-[#1b1c1a]">{displayName}</p>
                                <p className="text-[11px] text-[#717a6d]">{cand.department_name || ''}</p>
                              </div>
                            </div>
                            <div className="col-span-3 flex items-center space-x-2">
                              <Star className="w-4 h-4 text-[#00450d]" />
                              <span className="text-xs font-semibold text-[#1b1c1a]">
                                {cand.party || 'No party specified'}
                              </span>
                            </div>
                            <div className="col-span-3 text-right space-y-1">
                              <p className="text-base font-black text-[#1b1c1a]">{votes.toLocaleString()}</p>
                              <div className="w-full bg-[#e9e8e4] h-1.5 rounded-full overflow-hidden">
                                <div className="bg-[#00450d] h-full" style={{ width: `${cand.percentage}%` }} />
                              </div>
                              <p className="text-[11px] font-semibold text-[#717a6d]">{cand.percentage}%</p>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
