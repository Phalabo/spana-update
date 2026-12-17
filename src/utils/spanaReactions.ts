import defaultImg from '../assets/spana/spana_default.png';
import happyImg from '../assets/spana/spana_happy.png';
import greetingImg from '../assets/spana/spana_greeting.png';
import thumbsUpImg from '../assets/spana/spana_thumbs_up.png';
import celebratingImg from '../assets/spana/spana_celebrating.png';
import thinkingImg from '../assets/spana/spana_thinking.png';
import curiousImg from '../assets/spana/spana_curious.png';
import ideaImg from '../assets/spana/spana_idea.png';
import reviewingImg from '../assets/spana/spana_reviewing.png';
import processingImg from '../assets/spana/spana_processing.png';
import listeningImg from '../assets/spana/spana_listening.png';
import searchingImg from '../assets/spana/spana_searching.png';
import apologeticImg from '../assets/spana/spana_apologetic.png';
import thankYouImg from '../assets/spana/spana_thank_you.png';
import encouragingImg from '../assets/spana/spana_encouraging.png';
import savedImg from '../assets/spana/spana_saved.png';
import approveImg from '../assets/spana/spana_approve.png';
import errorImg from '../assets/spana/spana_retry.png';

export type SpanaReactionState =
  | 'default'
  | 'greeting'
  | 'listening'
  | 'thinking'
  | 'processing'
  | 'reviewing'
  | 'saved'
  | 'approve'
  | 'celebrating'
  | 'idea'
  | 'encouraging'
  | 'happy'
  | 'curious'
  | 'searching'
  | 'thumbs_up'
  | 'thank_you'
  | 'apologetic'
  | 'error';

export interface SpanaReactionMeta {
  src: string;
  label: string;
  caption: string;
  alt: string;
}

export const SPANA_REACTIONS: Record<SpanaReactionState, SpanaReactionMeta> = {
  default: {
    src: defaultImg,
    label: 'Spana CV Coach',
    caption: 'Ready whenever you want to add or update your CV details.',
    alt: 'Spana smiling warmly',
  },
  greeting: {
    src: greetingImg,
    label: 'Ready to chat',
    caption: 'Tell me about yourself and I will build your CV as we talk.',
    alt: 'Spana waving hello',
  },
  listening: {
    src: listeningImg,
    label: 'Listening',
    caption: 'Go ahead — type or speak your response.',
    alt: 'Spana waiting attentively for your response',
  },
  thinking: {
    src: thinkingImg,
    label: 'Thinking',
    caption: 'Putting your answer together and checking what to ask next.',
    alt: 'Spana thinking carefully',
  },
  processing: {
    src: processingImg,
    label: 'Saving & organising',
    caption: 'Extracting your details and auto-filling the Form view.',
    alt: 'Spana processing your CV details',
  },
  reviewing: {
    src: reviewingImg,
    label: 'Checking details',
    caption: 'Checking every section of your CV so nothing important is missed.',
    alt: 'Spana wearing glasses and checking your CV',
  },
  saved: {
    src: savedImg,
    label: 'Saved to Form',
    caption: 'Your answers are saved and updated in the Form view.',
    alt: 'Spana celebrating saved progress with a checkmark',
  },
  approve: {
    src: approveImg,
    label: 'Ready to Preview',
    caption: 'Your CV is looking sharp — open Preview to check your layout and pick a template.',
    alt: 'Spana holding your completed CV ready to preview',
  },
  celebrating: {
    src: celebratingImg,
    label: 'Awesome progress',
    caption: 'Strong details added — your CV is taking great shape.',
    alt: 'Spana celebrating your CV progress',
  },
  idea: {
    src: ideaImg,
    label: 'Helpful tip',
    caption: 'Try a quick suggestion or open Form to add or edit fields yourself.',
    alt: 'Spana with a bright CV idea',
  },
  encouraging: {
    src: encouragingImg,
    label: 'Keep going',
    caption: 'Share whatever you remember — we can refine it together.',
    alt: 'Spana smiling encouragingly',
  },
  happy: {
    src: happyImg,
    label: 'Great update',
    caption: 'That fits cleanly into your CV.',
    alt: 'Spana smiling happily',
  },
  curious: {
    src: curiousImg,
    label: 'Quick question',
    caption: 'Tell me a little more so I can fill this section accurately.',
    alt: 'Spana looking curious',
  },
  searching: {
    src: searchingImg,
    label: 'Checking matches',
    caption: 'Scanning details for the best CV wording and role alignment.',
    alt: 'Spana searching and checking details',
  },
  thumbs_up: {
    src: thumbsUpImg,
    label: 'Looking good',
    caption: 'Everything in that section is solid.',
    alt: 'Spana giving a thumbs up',
  },
  thank_you: {
    src: thankYouImg,
    label: 'Got it, thanks',
    caption: 'Thanks for sharing — moving smoothly to the next detail.',
    alt: 'Spana smiling warmly to say thank you',
  },
  apologetic: {
    src: apologeticImg,
    label: 'Let us double-check',
    caption: 'Please confirm or re-send that detail so I save it accurately.',
    alt: 'Spana asking to confirm a detail',
  },
  error: {
    src: errorImg,
    label: 'Needs attention',
    caption: 'Something needed a second look — try sending that again.',
    alt: 'Spana flagging an error to retry',
  },
};
