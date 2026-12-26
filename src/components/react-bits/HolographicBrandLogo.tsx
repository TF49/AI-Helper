import React, { useState, useRef, useCallback, useEffect } from "react";
import { motion, useMotionValue, useSpring, useTransform, AnimatePresence } from "motion/react";
import brandLogoImg from "@/assets/logo.png";
import { cn } from "@/lib/utils";

interface HolographicBrandLogoProps {
  size?: number;
  className?: string;
  interactive?: boolean;
}

interface ClickParticle {
  id: number;
  angle: number;
  distance: number;
  size: number;
  color: string;
}

interface ClickWave {
  id: number;
  x: number;
  y: number;
}

/**
 * AI-Helper 3D 全息品牌 Logo 精细动画组件
 *
 * 核心特性：
 * 1. 3D 全息空间多层视差：鼠标位置映射品牌徽标倾角与全息投射透视
 * 2. 丰富动态全息光效：
 *    - 垂直光子扫描线（Vertical Hologram Scanline）循环扫过
 *    - 午夜蓝与光标青光学流光（Holographic Sheen）随角度转动
 *    - 动态镜面反射光斑（Specular Highlight Tracking）
 * 3. 增强型赛博全息底座（Cybernetic Holographic Emitter）：
 *    - 倾斜 3D 透视底座，双向旋转刻度光环
 *    - 同心全息能量波纹（Concentric Ripple Pulse）自内向外周期发散
 *    - 垂直全息投影光椎（Volumetric Light Rays）向上承托
 * 4. 空间全息量子微粒场（Quantum Stardust）：常驻轨道微光呼吸漂浮
 * 5. 沉浸式鼠标点击动画（Interactive Click & Haptic Recoil）：
 *    - 3D 触觉弹性下潜与弹跳回振（Recoil Spring）
 *    - 点击全息能量爆发冲击波（Holographic Shockwave Blast）
 *    - 8 向全息光子溅射粒子（Quantum Particle Burst）
 *    - 点击过曝全息能量闪光（Energy Surge Bloom）
 */
export const HolographicBrandLogo: React.FC<HolographicBrandLogoProps> = ({
  size = 140,
  className = "",
  interactive = true,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<number[]>([]);
  const [isHovered, setIsHovered] = useState(false);
  const [isPressed, setIsPressed] = useState(false);
  const [clickWaves, setClickWaves] = useState<ClickWave[]>([]);
  const [clickParticles, setClickParticles] = useState<ClickParticle[]>([]);
  const [isEnergySurge, setIsEnergySurge] = useState(false);

  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, []);

  // 鼠标交互 3D 视差弹性动画
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);

  const springConfig = { damping: 18, stiffness: 200, mass: 0.5 };
  const rotateX = useSpring(useTransform(mouseY, [-0.5, 0.5], [16, -16]), springConfig);
  const rotateY = useSpring(useTransform(mouseX, [-0.5, 0.5], [-20, 20]), springConfig);
  const lightX = useTransform(mouseX, [-0.5, 0.5], ["20%", "80%"]);
  const lightY = useTransform(mouseY, [-0.5, 0.5], ["20%", "80%"]);

  // 鼠标移动
  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!interactive || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    mouseX.set(x);
    mouseY.set(y);
  };

  const handleMouseEnter = () => {
    if (!interactive) return;
    setIsHovered(true);
  };

  const handleMouseLeave = () => {
    if (!interactive) return;
    setIsHovered(false);
    setIsPressed(false);
    mouseX.set(0);
    mouseY.set(0);
  };

  // 鼠标按下与弹起 (3D 按压触觉反馈)
  const handleMouseDown = () => {
    if (!interactive) return;
    setIsPressed(true);
  };

  const handleMouseUp = () => {
    if (!interactive) return;
    setIsPressed(false);
  };

  // 鼠标点击瞬间：激发全息能量波纹 + 光子飞溅粒子 + 过曝闪光
  const handleClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (!interactive || !containerRef.current) return;

    const rect = containerRef.current.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    const waveId = Date.now();
    setClickWaves((prev) => [...prev.slice(-3), { id: waveId, x: clickX, y: clickY }]);

    // 生成 8 颗全息光子溅射粒子（贴合午夜蓝 + 光标青 + Bob 蓝品牌色系）
    const colors = [
      "#34C4FF", // cursor cyan
      "#63DDFF", // bright cyan
      "#1D63F0", // Bob blue
      "#5A92FF", // sky blue
      "#8DB4FF", // soft blue
      "#A78BFA", // subtle indigo highlight
      "#D9F7FF", // ice cyan
      "#FFFFFF", // pure white
    ];
    const newParticles: ClickParticle[] = Array.from({ length: 8 }).map((_, i) => ({
      id: waveId + i,
      angle: (i * 45 + (Math.random() * 20 - 10)) * (Math.PI / 180),
      distance: 38 + Math.random() * 32,
      size: 3 + Math.random() * 2.5,
      color: colors[i % colors.length],
    }));

    setClickParticles((prev) => [...prev.slice(-16), ...newParticles]);

    // 触发过曝能量潮汐
    setIsEnergySurge(true);
    const surgeTimer = window.setTimeout(() => {
      setIsEnergySurge(false);
    }, 450);

    // 自动清理过期波纹与粒子
    const clearTimer = window.setTimeout(() => {
      setClickWaves((prev) => prev.filter((w) => w.id !== waveId));
      setClickParticles((prev) => prev.filter((p) => !newParticles.some((np) => np.id === p.id)));
      timersRef.current = timersRef.current.filter((id) => id !== surgeTimer && id !== clearTimer);
    }, 900);

    timersRef.current.push(surgeTimer, clearTimer);
  }, [interactive]);

  const outerRingSize = Math.round(size * 0.92);
  const innerRingSize = Math.round(size * 0.68);
  const coreGlowSize = Math.round(size * 0.34);

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onClick={handleClick}
      style={{
        width: size,
        height: size,
        perspective: 1000,
      }}
      className={cn(
        "relative flex items-center justify-center select-none cursor-pointer group active:cursor-grabbing",
        className
      )}
      title="点击体验 AI Helper 3D 全息能量交互"
    >
      {/* ── 1. 底部赛博全息发射基座与同心微光波纹 ── */}
      <div
        className="absolute -bottom-4 inset-x-0 h-14 pointer-events-none flex items-center justify-center"
        style={{ perspective: 600, transformStyle: "preserve-3d" }}
      >
        {/* 柔和的环境极光光晕 */}
        <div
          className={cn(
            "w-4/5 h-8 rounded-full blur-xl transition-all duration-500",
            isEnergySurge ? "opacity-90 scale-125" : isHovered ? "opacity-75 scale-105" : "opacity-50 dark:opacity-45"
          )}
          style={{
            background:
              "radial-gradient(ellipse at center, rgba(52, 196, 255, 0.58), rgba(29, 99, 240, 0.45), transparent 72%)",
          }}
        />

        {/* 垂直全息投影光束 (Volumetric Projection Beam) */}
        <div
          className="absolute bottom-2 w-28 h-20 pointer-events-none opacity-25 dark:opacity-35"
          style={{
            background:
              "linear-gradient(to top, rgba(52, 196, 255, 0.4) 0%, rgba(29, 99, 240, 0.16) 60%, transparent 100%)",
            clipPath: "polygon(20% 100%, 80% 100%, 100% 0%, 0% 0%)",
            filter: "blur(4px)",
          }}
        />

        {/* 3D 倾斜地面发射盘系统 */}
        <div
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
          style={{ transform: "rotateX(75deg)" }}
        >
          {/* 外层大光环：科技虚线自转 */}
          <div
            className={cn(
              "rounded-full border border-cyan-400/45 dark:border-cyan-400/40 border-dashed transition-all duration-300",
              isEnergySurge && "scale-115 border-cyan-300 border-solid shadow-[0_0_15px_rgba(52,196,255,0.8)]"
            )}
            style={{
              width: outerRingSize,
              height: outerRingSize,
              animation: isEnergySurge
                ? "spin 3s linear infinite"
                : isHovered
                ? "spin 8s linear infinite"
                : "spin 14s linear infinite",
            }}
          />

          {/* 中层光环：逆时针细密刻度 */}
          <div
            className={cn(
              "absolute rounded-full border border-blue-500/50 dark:border-blue-400/45 border-dotted transition-all duration-300",
              isEnergySurge && "border-blue-400 shadow-[0_0_12px_rgba(90,146,255,0.8)]"
            )}
            style={{
              width: innerRingSize,
              height: innerRingSize,
              animation: isEnergySurge
                ? "spin 2s linear infinite reverse"
                : isHovered
                ? "spin 5s linear infinite reverse"
                : "spin 9s linear infinite reverse",
            }}
          />

          {/* 内层中心微光聚焦核 */}
          <div
            className={cn(
              "absolute rounded-full bg-cyan-400/35 blur-[2px] transition-all duration-300",
              isEnergySurge ? "scale-150 bg-cyan-300/65" : "animate-pulse"
            )}
            style={{
              width: coreGlowSize,
              height: coreGlowSize,
            }}
          />

          {/* 周期性向外扩散的全息底座脉冲波 */}
          <motion.div
            className="absolute rounded-full border border-cyan-400/60 dark:border-cyan-400/50"
            animate={{
              width: [`${Math.round(size * 0.22)}px`, `${Math.round(size * 0.8)}px`],
              height: [`${Math.round(size * 0.22)}px`, `${Math.round(size * 0.8)}px`],
              opacity: [0.8, 0],
            }}
            transition={{
              duration: 2.6,
              repeat: Infinity,
              ease: "easeOut",
            }}
          />
        </div>
      </div>

      {/* ── 2. 悬浮的 3D 全息 Logo 主体 (受鼠标倾角、呼吸与物理点击驱动) ── */}
      <motion.div
        style={{
          rotateX: interactive ? rotateX : 0,
          rotateY: interactive ? rotateY : 0,
          transformStyle: "preserve-3d",
        }}
        animate={{
          y: isPressed ? 4 : [-6, 5, -6],
          rotateZ: isPressed ? 0 : [-1.5, 1.5, -1.5],
          scale: isPressed ? 0.91 : isHovered ? 1.05 : 1,
          z: isPressed ? -25 : 0,
        }}
        transition={{
          y: isPressed
            ? { duration: 0.1, ease: "easeOut" }
            : { duration: 4.5, repeat: Infinity, ease: "easeInOut" },
          rotateZ: isPressed
            ? { duration: 0.1 }
            : { duration: 6.2, repeat: Infinity, ease: "easeInOut" },
          scale: isPressed
            ? { type: "spring", damping: 12, stiffness: 400 }
            : { type: "spring", damping: 16, stiffness: 220 },
          z: { duration: 0.1 },
        }}
        className="relative w-full h-full flex items-center justify-center"
      >
        {/* 后置全息能量星云辉光层 (景深纵深) */}
        <div
          className={cn(
            "absolute inset-2 rounded-full blur-2xl transition-all duration-500 pointer-events-none",
            isEnergySurge
              ? "opacity-95 scale-120"
              : isHovered
              ? "opacity-80 scale-105"
              : "opacity-55 dark:opacity-50"
          )}
          style={{
            background:
              "radial-gradient(circle, rgba(52, 196, 255, 0.42) 0%, rgba(29, 99, 240, 0.36) 45%, rgba(20, 41, 94, 0.28) 75%, transparent 100%)",
            transform: "translateZ(-30px)",
          }}
        />

        {/* Bob AI Helper 官方徽标 */}
        <img
          src={brandLogoImg}
          alt="Bob AI Helper 3D Hologram Logo"
          width={size}
          height={size}
          draggable={false}
          className={cn(
            "relative z-10 w-full h-full object-contain transition-all duration-300",
            isEnergySurge
              ? "drop-shadow-[0_0_28px_rgba(52,196,255,0.75)]"
              : "drop-shadow-[0_14px_26px_rgba(20,41,94,0.34)] dark:drop-shadow-[0_14px_28px_rgba(52,196,255,0.28)]"
          )}
          style={{
            transform: "translateZ(20px)",
          }}
        />

        {/* ── 3. 全息动态流光与激光扫描线层 (贴合超椭圆图标轮廓) ── */}
        <div
          className="absolute inset-0 z-20 pointer-events-none mix-blend-screen opacity-55 dark:opacity-65 overflow-hidden"
          style={{
            transform: "translateZ(35px)",
            WebkitMaskImage: `url("${brandLogoImg}")`,
            maskImage: `url("${brandLogoImg}")`,
            WebkitMaskSize: "contain",
            maskSize: "contain",
            WebkitMaskRepeat: "no-repeat",
            maskRepeat: "no-repeat",
            WebkitMaskPosition: "center",
            maskPosition: "center",
          }}
        >
          {/* 棱镜光谱流光 (午夜蓝与光标青为主的 360° 全息流光) */}
          <div
            className="w-[200%] h-[200%] absolute -top-1/2 -left-1/2"
            style={{
              animation: isEnergySurge ? "spin 2.5s linear infinite" : "spin 6s linear infinite",
              background: `
                conic-gradient(
                  from 0deg,
                  rgba(255, 255, 255, 0) 0deg,
                  rgba(52, 196, 255, 0.35) 60deg,
                  rgba(90, 146, 255, 0.32) 120deg,
                  rgba(255, 255, 255, 0.24) 180deg,
                  rgba(99, 221, 255, 0.35) 240deg,
                  rgba(29, 99, 240, 0.3) 300deg,
                  rgba(255, 255, 255, 0) 360deg
                )
              `,
            }}
          />

          {/* 垂直激光扫描线 (Vertical Laser Scanline Beam) */}
          <motion.div
            className="absolute inset-x-0 h-4 bg-gradient-to-b from-transparent via-cyan-200/80 to-transparent pointer-events-none"
            animate={{
              top: ["-20%", "120%"],
            }}
            transition={{
              duration: 2.8,
              repeat: Infinity,
              ease: "linear",
            }}
          />

          {/* 鼠标高光镜面反射跟踪 */}
          <motion.div
            className="absolute inset-0 pointer-events-none"
            style={{
              background: useTransform(
                [lightX, lightY],
                ([x, y]) =>
                  `radial-gradient(circle 70px at ${x} ${y}, rgba(255,255,255,0.65) 0%, rgba(99,221,255,0.18) 40%, rgba(255,255,255,0) 80%)`
              ),
            }}
          />

          {/* 点击瞬间全息过曝闪光 (Energy Surge Flash) */}
          {isEnergySurge && (
            <motion.div
              initial={{ opacity: 0.85 }}
              animate={{ opacity: 0 }}
              transition={{ duration: 0.4, ease: "easeOut" }}
              className="absolute inset-0 bg-white/80"
            />
          )}
        </div>

        {/* ── 4. 空间全息量子星尘微粒 (Ambient Quantum Sparkles) ── */}
        <motion.div
          animate={{
            opacity: [0.3, 1, 0.3],
            scale: [0.8, 1.25, 0.8],
            y: [-3, 3, -3],
          }}
          transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
          className="absolute -top-1 right-2 w-2 h-2 rounded-full bg-cyan-300 dark:bg-cyan-200 shadow-[0_0_8px_#34C4FF] pointer-events-none z-30"
          style={{ transform: "translateZ(42px)" }}
        />
        <motion.div
          animate={{
            opacity: [0.8, 0.2, 0.8],
            scale: [1.15, 0.75, 1.15],
            y: [3, -3, 3],
          }}
          transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut", delay: 0.5 }}
          className="absolute bottom-6 -left-1 w-1.5 h-1.5 rounded-full bg-blue-400 dark:bg-blue-300 shadow-[0_0_8px_#5A92FF] pointer-events-none z-30"
          style={{ transform: "translateZ(32px)" }}
        />
        <motion.div
          animate={{
            opacity: [0.2, 0.95, 0.2],
            scale: [0.7, 1.3, 0.7],
            x: [-2, 2, -2],
          }}
          transition={{ duration: 2.9, repeat: Infinity, ease: "easeInOut", delay: 1.1 }}
          className="absolute top-9 -right-2 w-1.5 h-1.5 rounded-full bg-sky-200 shadow-[0_0_7px_#63DDFF] pointer-events-none z-30"
          style={{ transform: "translateZ(38px)" }}
        />
        <motion.div
          animate={{
            opacity: [0.4, 0.9, 0.4],
            scale: [0.8, 1.2, 0.8],
          }}
          transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut", delay: 0.8 }}
          className="absolute -bottom-1 right-4 w-1 h-1 rounded-full bg-cyan-200 shadow-[0_0_6px_#34C4FF] pointer-events-none z-30"
          style={{ transform: "translateZ(28px)" }}
        />
      </motion.div>

      {/* ── 5. 鼠标点击：全息能量冲击波爆炸 (Holographic Shockwave Rings) ── */}
      <AnimatePresence>
        {clickWaves.map((wave) => (
          <motion.div
            key={wave.id}
            initial={{
              width: 20,
              height: 20,
              opacity: 0.95,
              scale: 0.6,
            }}
            animate={{
              width: size * 1.8,
              height: size * 1.8,
              opacity: 0,
              scale: 1,
            }}
            exit={{ opacity: 0 }}
            transition={{
              duration: 0.75,
              ease: [0.16, 1, 0.3, 1], // 精细的指数衰减曲线
            }}
            className="absolute rounded-full pointer-events-none z-40 border-2 border-cyan-400 dark:border-cyan-300 shadow-[0_0_16px_rgba(52,196,255,0.7)]"
            style={{
              left: "50%",
              top: "50%",
              transform: "translate(-50%, -50%)",
            }}
          />
        ))}
      </AnimatePresence>

      {/* ── 6. 鼠标点击：全息光子溅射粒子群 (Quantum Particle Burst) ── */}
      <AnimatePresence>
        {clickParticles.map((particle) => {
          const targetX = Math.cos(particle.angle) * particle.distance;
          const targetY = Math.sin(particle.angle) * particle.distance;

          return (
            <motion.div
              key={particle.id}
              initial={{
                x: 0,
                y: 0,
                scale: 1,
                opacity: 1,
              }}
              animate={{
                x: targetX,
                y: targetY,
                scale: 0,
                opacity: 0,
              }}
              exit={{ opacity: 0 }}
              transition={{
                duration: 0.65,
                ease: [0.22, 1, 0.36, 1],
              }}
              className="absolute rounded-full pointer-events-none z-40"
              style={{
                left: "50%",
                top: "50%",
                width: particle.size,
                height: particle.size,
                backgroundColor: particle.color,
                boxShadow: `0 0 8px ${particle.color}`,
              }}
            />
          );
        })}
      </AnimatePresence>
    </div>
  );
};
