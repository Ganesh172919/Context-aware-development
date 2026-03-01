import Head from 'next/head';
import React from 'react';

// Pseudo-implementation for SEO-optimized Public Context pages
export default function BlogPost({ post, graphContext }: any) {
    if (!post) return <div>Loading...</div>;

    return (
        <div className="min-h-screen bg-slate-50 text-slate-900 font-sans selection:bg-blue-200">
            <Head>
                <title>{post.title} | ContextOS Knowledge Base</title>
                <meta name="description" content={post.seoSummary || `Learn how ContextOS helps with ${post.title}`} />
                {/* Rich Meta Tags for Social & SEO */}
                <meta property="og:title" content={post.title} />
                <meta property="og:description" content={post.seoSummary} />
                <meta property="og:type" content="article" />
                <meta name="twitter:card" content="summary_large_image" />
                <link rel="canonical" href={`https://contextos.dev/blog/${post.slug}`} />
            </Head>

            <header className="px-6 py-6 max-w-4xl mx-auto border-b border-slate-200 flex items-center justify-between">
                <div className="font-bold text-xl tracking-tight text-blue-600">ContextOS</div>
                <nav className="text-sm font-medium text-slate-500 space-x-6">
                    <a href="/features" className="hover:text-slate-900 transition-colors">Platform</a>
                    <a href="/pricing" className="hover:text-slate-900 transition-colors">Pricing</a>
                    <a href="/dashboard" className="bg-slate-900 text-white px-4 py-2 rounded shadow hover:bg-slate-800 transition-all">Sign In</a>
                </nav>
            </header>

            <main className="max-w-3xl mx-auto py-12 px-6">
                <article>
                    <div className="text-sm font-semibold text-blue-600 tracking-wider uppercase mb-3">Case Study</div>
                    <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight mb-6 leading-tight">
                        {post.title}
                    </h1>
                    <div className="flex items-center text-slate-500 text-sm mb-10 pb-10 border-b border-slate-200">
                        <span>By ContextOS Swarm Analytics</span>
                        <span className="mx-3">•</span>
                        <time dateTime={post.date}>{new Date(post.date).toLocaleDateString()}</time>
                    </div>

                    <div className="prose prose-lg prose-blue max-w-none text-slate-700 leading-relaxed" 
                         dangerouslySetInnerHTML={{ __html: post.htmlContent }}>
                    </div>

                    {graphContext && (
                        <div className="mt-16 p-8 bg-blue-50 border border-blue-100 rounded-xl">
                            <h3 className="text-xl font-bold text-blue-900 mb-4">Related Context Graph Nodes</h3>
                            <ul className="space-y-3">
                                {graphContext.nodes.map((n: any) => (
                                    <li key={n.id} className="flex items-start">
                                        <span className="text-blue-500 mr-2">↳</span>
                                        <span className="font-medium text-slate-800">{n.statement}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </article>

                <div className="mt-20 p-10 bg-gradient-to-br from-slate-900 to-blue-900 rounded-2xl text-center shadow-2xl">
                    <h2 className="text-2xl font-bold text-white mb-4">Ready to fix context amnesia?</h2>
                    <p className="text-slate-300 mb-8 max-w-md mx-auto">Get your team on the ContextOS platform and never lose the "why" behind your code again.</p>
                    <a href="/signup" className="inline-block bg-white text-blue-900 px-8 py-3 rounded-lg font-bold shadow hover:-translate-y-1 transition-transform">
                        Start for Free
                    </a>
                </div>
            </main>
        </div>
    );
}

// Pseudo Static Props for Next.js SEO optimization
export async function getStaticProps({ params }: any) {
    // In real system, this fetches from PostgreSQL or Headless CMS
    return {
        props: {
            post: {
                title: "How Team X Prevented 400 Bugs using Invariant Guardrails",
                seoSummary: "A deep dive into how strict ContextOS invariant checking saves millions in debugging time.",
                slug: params?.slug || "case-study-test",
                date: new Date().toISOString(),
                htmlContent: "<p>When dealing with huge codebases, memory is the first thing to fail. Here's how...</p>"
            },
            graphContext: {
                nodes: [
                    { id: 'CTX-1', statement: 'Code must adhere to zero-trust permissions.' },
                    { id: 'CTX-2', statement: 'API keys must not be hardcoded.' }
                ]
            }
        },
        revalidate: 3600 // Regenerate every hour
    };
}

export async function getStaticPaths() {
    return {
        paths: [], // Pre-render popular posts
        fallback: 'blocking'
    };
}
