#!/usr/bin/env python3
"""Generate a one-page TrustLayer YC referral PDF."""
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import inch
from reportlab.lib.colors import HexColor, white
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_LEFT, TA_CENTER
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, HRFlowable,
)

NAVY = HexColor("#0F172A")
INK = HexColor("#111827")
MUTED = HexColor("#6B7280")
ACCENT = HexColor("#1D4ED8")
LIGHT = HexColor("#EEF2FF")
LINE = HexColor("#E5E7EB")

PAGE_W, PAGE_H = letter
MARGIN = 0.55 * inch

def st(name, **kw):
    base = dict(fontName="Helvetica", fontSize=9, leading=12.5, textColor=INK, alignment=TA_LEFT)
    base.update(kw)
    return ParagraphStyle(name, **base)

title_s   = st("title",  fontName="Helvetica-Bold", fontSize=20, leading=23, textColor=NAVY)
subtitle_s= st("sub",    fontSize=10.5, leading=14, textColor=MUTED)
h2_s      = st("h2", fontName="Helvetica-Bold", fontSize=10.5, leading=13, textColor=ACCENT, spaceBefore=6, spaceAfter=2)
body_s    = st("body", fontSize=8.6, leading=11.6, textColor=INK)
small_s   = st("small", fontSize=7.6, leading=9.6, textColor=MUTED)
bullet_s  = st("bullet", fontSize=8.6, leading=11.6, leftIndent=10, bulletIndent=2)

doc = SimpleDocTemplate(
    "TrustLayer_YC_Referral_OnePager.pdf",
    pagesize=letter,
    leftMargin=MARGIN, rightMargin=MARGIN,
    topMargin=0.45*inch, bottomMargin=0.45*inch,
    title="TrustLayer — YC Referral One-Pager",
    author="TrustLayer",
)

story = []

# ---------- Header ----------
story.append(Paragraph("TrustLayer", title_s))
story.append(Spacer(1, 2))
story.append(Paragraph(
    "TrustLayer provides APIs and SDKs for evaluating consent-aware session-risk signals. "
    "Recommendations depend on available evidence and are not proof of identity or humanity.",
    subtitle_s,
))
story.append(Spacer(1, 4))
story.append(HRFlowable(width="100%", thickness=2, color=ACCENT, spaceAfter=6))

# ---------- The problem / What we're solving ----------
story.append(Paragraph("What we're solving", h2_s))
story.append(Paragraph(
    "Generative AI has made synthetic media and impersonation tools more accessible, increasing the need to "
    "review risk signals across digital interactions. Many products focus on a specific stage or signal. "
    "TrustLayer's hypothesis is that some product teams need a configurable, session-level view that combines "
    "available signals and preserves their provenance. The size and urgency of this need must be validated with "
    "buyers before it is treated as an established market.",
    body_s,
))

# ---------- The product ----------
story.append(Paragraph("The product", h2_s))
story.append(Paragraph(
    "TrustLayer is two pieces: <b>TrustLayerOS</b>, a pilot-stage service that evaluates available session-risk "
    "signals under customer policy, and <b>TrustLayerSDK</b>, a client for collecting consent-aware signals and "
    "submitting them for evaluation. It does not establish identity, unique personhood, or that a participant is "
    "human.",
    body_s,
))
story.append(Paragraph(
    "The SDK can collect behavior, device, and network signals plus optional media when the user has given consent. "
    "TrustLayerOS returns a policy recommendation (<b>allow · monitor · verify · review · restrict · block</b>) with signal "
    "and model provenance. Fields such as <i>human_probability</i> are not calibrated probabilities unless "
    "validated for the customer's intended use. Remote interview/session review is one use-case hypothesis, not a "
    "proven market wedge; any expansion depends on customer evidence.",
    body_s,
))

# How it works (three mini columns)
story.append(Spacer(1, 2))
hw = Table([
    [Paragraph("<b>1 · Capture</b><br/>Collect configured signals; request consent before optional media", body_s),
     Paragraph("<b>2 · Evaluate</b><br/>TrustLayerOS applies current models and rules with field provenance", body_s),
     Paragraph("<b>3 · Respond</b><br/>Customer policy returns a recommendation; uncertain or missing evidence needs review", body_s)],
], colWidths=[(PAGE_W - 2*MARGIN - 12)/3]*3)
hw.setStyle(TableStyle([
    ("BACKGROUND", (0,0), (-1,-1), LIGHT),
    ("VALIGN", (0,0), (-1,-1), "TOP"),
    ("LEFTPADDING", (0,0), (-1,-1), 7), ("RIGHTPADDING", (0,0), (-1,-1), 7),
    ("TOPPADDING", (0,0), (-1,-1), 6), ("BOTTOMPADDING", (0,0), (-1,-1), 6),
    ("LINEBELOW", (0,0), (-1,-1), 0.5, LINE),
]))
story.append(hw)

# ---------- Why now ----------
story.append(Paragraph("Why now", h2_s))
story.append(Paragraph(
    "Generative tools can lower barriers to impersonation and increase the volume of interactions teams must review. "
    "TrustLayer is exploring whether a developer-first API, configurable policies, and consent-aware signal handling "
    "can help a specific buyer make that review more useful. The product remains pilot-stage; model performance, "
    "customer outcomes, and production service levels must be demonstrated before broader claims are made.",
    body_s,
))

# ---------- Differentiation ----------
story.append(Paragraph("Complements existing controls; does not replace identity proof.", h2_s))
diff = Table([
    [Paragraph("Edge bot controls", body_s), Paragraph("May help mitigate automated traffic; not a full session-risk evaluation", small_s)],
    [Paragraph("Document verification", body_s), Paragraph("Can support onboarding identity checks; TrustLayer does not verify documents", small_s)],
    [Paragraph("Proof-of-personhood", body_s), Paragraph("Aims at uniqueness; TrustLayer does not establish unique personhood", small_s)],
    [Paragraph("TrustLayer", body_s), Paragraph("Evaluates available session-risk signals under customer policy; validate each use case", small_s)],
], colWidths=[1.7*inch, (PAGE_W - 2*MARGIN - 1.7*inch)])
diff.setStyle(TableStyle([
    ("VALIGN", (0,0), (-1,-1), "TOP"),
    ("LINEBELOW", (0,0), (-1,-2), 0.4, LINE),
    ("LEFTPADDING", (0,0), (-1,-1), 0), ("RIGHTPADDING", (0,0), (-1,-1), 6),
    ("TOPPADDING", (0,0), (-1,-1), 2.5), ("BOTTOMPADDING", (0,0), (-1,-1), 2.5),
    ("TEXTCOLOR", (0,0), (0,-1), ACCENT),
    ("FONTNAME", (0,0), (0,-1), "Helvetica-Bold"),
]))
story.append(diff)

# ---------- The ask / closing ----------
story.append(Spacer(1, 5))
story.append(HRFlowable(width="100%", thickness=1, color=LINE, spaceAfter=5))
story.append(Paragraph("Help us get into Y Combinator", h2_s))
story.append(Paragraph(
    "We're applying to YC to explore session-risk infrastructure. If you know product teams with costly manual "
    "review or impersonation workflows who are willing to help validate this problem and a consent-aware pilot, "
    "please refer us. We are looking for evidence about the buyer, the measurable outcome, and the safeguards the "
    "workflow requires.",
    body_s,
))
story.append(Spacer(1, 4))
footer = Table([
    [Paragraph('<b>GitHub:</b> TrustLayerSDK · TrustLayerOS · TrustLayerDocs', small_s),
     Paragraph('<b>One-liner:</b> "Can I trust this interaction?"', small_s)],
], colWidths=[(PAGE_W - 2*MARGIN)/2]*2)
footer.setStyle(TableStyle([
    ("VALIGN", (0,0), (-1,-1), "MIDDLE"),
    ("LEFTPADDING", (0,0), (-1,-1), 0), ("RIGHTPADDING", (0,0), (-1,-1), 6),
    ("TOPPADDING", (0,0), (-1,-1), 2), ("BOTTOMPADDING", (0,0), (-1,-1), 2),
]))
story.append(footer)

doc.build(story)
print("PDF built: TrustLayer_YC_Referral_OnePager.pdf")
