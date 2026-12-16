import "./prepare-art.css";

const colors = ["#f9efd6", "#edb340", "#b74429", "#702c24", "#302725", "#274966", "#63725b"];

/** Each object stays on the same sheet while the assistant connects. */
export function PrepareArt({ connected, waiting }: { connected: boolean; waiting: boolean }) {
  return (
    <div className="prepare-art" data-mode={connected ? "portrait" : waiting ? "gather" : "tools"}>
      <svg className="desk-tools" viewBox="0 0 700 660" aria-hidden="true">
        <defs>
          <linearGradient id="walnut" x2=".75" y2="1">
            <stop stopColor="#e3b47d" />
            <stop offset=".46" stopColor="#c28a55" />
            <stop offset="1" stopColor="#8d5434" />
          </linearGradient>
          <linearGradient id="nickel">
            <stop stopColor="#554f46" />
            <stop offset=".22" stopColor="#fdf8ed" />
            <stop offset=".48" stopColor="#bbb8b1" />
            <stop offset=".77" stopColor="#77746b" />
            <stop offset="1" stopColor="#38352f" />
          </linearGradient>
          <linearGradient id="bristle">
            <stop stopColor="#271911" />
            <stop offset=".35" stopColor="#97653d" />
            <stop offset=".8" stopColor="#5d3019" />
            <stop offset="1" stopColor="#2d1d16" />
          </linearGradient>
          <pattern
            id="wood-lines"
            width="200"
            height="26"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(-24)"
          >
            <path
              d="M0 1Q70 4 100 2T200 1M0 8 Q80 6 150 9L200 8M0 18Q100 15 200 18M0 23H200"
              stroke="#5b3219"
              opacity=".21"
              fill="none"
            />
          </pattern>
          <path
            id="palette-shape"
            fillRule="evenodd"
            d="M88 296C63 181 189 93 315 97C452 101 548 188 526 272C511 330 429 299 406 349C380 406 442 427 389 475C326 532 126 459 88 296ZM339 342C306 347 281 411 321 416C362 419 383 332 339 342Z"
          />
          <g id="paint-dab">
            <path
              d="M-24 8Q-33-7-14-15L-7-20Q-1-15 7-17Q29-14 24 2L31 10Q14 9 9 16Q-17 24-24 8"
              fill="#422918"
              opacity=".53"
              transform="translate(1 4)"
            />
            <path
              d="M-24 8Q-33-7-14-15L-7-20Q-1-15 7-17Q29-14 24 2L31 10Q14 9 9 16Q-17 24-24 8"
              fill="currentColor"
            />
            <path d="M-23 6Q-24-9-8-12L8-11Q-17-4-11 12Z" fill="#fff" opacity=".26" />
            <path
              d="M-16-5Q-8-14 9-12M-18 1L-20 6"
              fill="none"
              stroke="white"
              strokeWidth="2"
              opacity=".6"
            />
            <path d="M-7 14Q13 10 18-4L21 5 26 8Z" opacity=".18" />
          </g>
          <g id="brush">
            <path d="M-11 117Q-5 503-2 515Q0 520 3 515Q7 460 11 117Z" fill="currentColor" />
            <path d="M-6 150L-2 451" stroke="#fff" strokeWidth="2" opacity=".38" />
            <path d="M-12 77Q-21 46-4 7Q-3 25 8 36Q19 49 12 77Z" fill="url(#bristle)" />
            <path
              d="M-6 69Q-10 47-4 21M1 69Q3 53-3 33M6 67L5 51"
              fill="none"
              stroke="#e7bc8a"
              opacity=".52"
            />
            <path d="M-14 74H14L11 148H-11Z" fill="url(#nickel)" stroke="#4e433a" />
            <path d="M-13 81H13M-12 135H12M-12 140H12" stroke="#554b40" strokeWidth="2" />
            <path d="M-11 153H11" stroke="#c79955" strokeWidth="5" />
          </g>
        </defs>
        <g className="desk-paper">
          <path fill="#fffdf6" d="M126 92H555V552H126Z" />
          <g fill="none" stroke="#5e5146" opacity=".54" strokeWidth="2">
            <path d="M185 467 366 510 503 431 332 387Z M186 465V302L331 237 505 269V433M366 510V337M175 298 366 337 519 263M331 231V389" />
            <path d="M203 440 277 326M202 449 288 329M207 453 293 331M221 455 303 334M231 458 314 335M243 461 324 337M256 463 334 339M267 465 345 340M278 468 355 343M291 472 357 367M303 474 358 389M315 476 359 410M327 480 359 428" />
          </g>
        </g>
        <g className="desk-palette">
          <use href="#palette-shape" y="8" fill="#6e4326" />
          <use href="#palette-shape" fill="url(#walnut)" stroke="#865234" strokeWidth="2" />
          <use href="#palette-shape" fill="url(#wood-lines)" />
          {[
            "151 292 -65",
            "160 218 -38",
            "212 170 12",
            "292 144 -13",
            "371 158 30",
            "439 192 12",
            "474 251 38",
          ].map((pt, i) => {
            const [x, y, rotation] = pt.split(" ");
            return (
              <use
                href="#paint-dab"
                key={pt}
                color={colors[i]}
                transform={`translate(${x} ${y}) rotate(${rotation})`}
              />
            );
          })}
          <path
            fill="#8d4229"
            opacity=".42"
            d="m219 271 51-57-24 36 76-45-41 34 34-9-77 58 18-22-46 38Z"
          />
          <path fill="#e8c69f" opacity=".76" d="m210 307 84-58-38 36 54-21-79 53 6-14-39 24Z" />
          <path
            fill="#4a4d48"
            opacity=".35"
            d="m363 222 5 18 37-20-46 57 34-16-62 48 16-42-27 17Z"
          />
        </g>
        <g className="desk-brushes">
          <use href="#brush" color="#92321f" transform="translate(534 50) rotate(18) scale(1.08)" />
          <use
            href="#brush"
            color="#293c42"
            transform="translate(612 112) rotate(27) scale(.78 1)"
          />
        </g>
        <g className="desk-pencil" transform="translate(100 560) rotate(-9)">
          <path d="M0 0H376L419 10 376 20H0Z" fill="#d7a46e" />
          <path d="M0 0H378L372 6 377 12 374 20H0Z" fill="#2c3d48" />
          <path d="M0 1H377L372 6H0Z" fill="#607684" />
          <path d="M0 15H375V20H0Z" fill="#1e262c" />
          <path d="M405 7 420 10 405 13Z" fill="#35302b" />
          <path d="M21 0V20M26 0V20" stroke="#e0c388" strokeWidth="3" />
        </g>
      </svg>
      <div className="prepare-photo" aria-hidden={!connected}>
        <img
          src={import.meta.env.BASE_URL + "blender-lessons/levels/prepare-nattier.jpg"}
          alt="画家手持画笔和调色板"
        />
        <span>路易·托凯《画家纳蒂埃》</span>
      </div>
    </div>
  );
}
