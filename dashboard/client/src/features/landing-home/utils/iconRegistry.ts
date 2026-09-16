import {
  Settings, BarChart3, ShieldCheck, Leaf, Target, Zap, Users, Factory, Database,
  BrainCircuit, Building2, Lightbulb, ArrowRight, RefreshCw, Save, Upload, Eye,
  ChevronDown, ChevronUp, Plus, Trash2, GripVertical, ExternalLink, CheckCircle2,
  AlertTriangle, Image as ImageIcon, Palette, Copy, Undo2
} from 'lucide-vue-next';

export const iconRegistry = {
  settings: Settings,
  chart: BarChart3,
  shield: ShieldCheck,
  leaf: Leaf,
  target: Target,
  bolt: Zap,
  users: Users,
  factory: Factory,
  database: Database,
  brain: BrainCircuit,
  building: Building2,
  lightbulb: Lightbulb,
  arrow: ArrowRight,
  refresh: RefreshCw,
  save: Save,
  upload: Upload,
  eye: Eye,
  down: ChevronDown,
  up: ChevronUp,
  plus: Plus,
  trash: Trash2,
  grip: GripVertical,
  external: ExternalLink,
  check: CheckCircle2,
  warning: AlertTriangle,
  image: ImageIcon,
  palette: Palette,
  copy: Copy,
  undo: Undo2,
} as const;

export type IconKey = keyof typeof iconRegistry;
