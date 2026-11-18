export const blenderLessons = [
  {
    id: "volume",
    topic: "体积",
    title: "从轮廓读出体积",
    summary: "轮廓和可见面的比例会随视角变，形体的体积保持一致。",
    caption: "同一视角下的方体、球体与圆柱。",
    source: {
      slides: "第 5、6、12 页",
      title: "结构与基本形体",
      note: "看毕加索《公牛图》逐步简化的过程。删去表面细节后，哪些轮廓仍让你看出身体的体块与重心？再回到 Blender 的三个形体，试着找出各自最容易辨认的轮廓。",
      images: [{ filename: "image29.jpeg", caption: "毕加索《公牛图》序列 · 第 12 页" }],
    },
    steps: [
      "打开练习。按住鼠标中键拖动，绕 Cube、Sphere、Cylinder 观察一圈。",
      "从接近水平的位置看，再把视角抬高。比较方体可见面的比例与圆柱顶面的椭圆。",
      "截取两个角度，指出哪些轮廓变了，以及哪些特征仍能帮助你认出形体。",
    ],
    question: "圆柱的顶面快成一条线时，圆柱发生了什么变化？",
    answer:
      "顶面的可见面积随视角变小，圆柱的尺寸没有变化。视角越接近顶面所在的平面，圆在画面里就越扁。",
  },
  {
    id: "perspective",
    topic: "透视",
    title: "用机位改变近远关系",
    summary: "比较近处与远处同尺寸的物体。把焦距和相机位置分开试。",
    caption: "从相机观察同尺寸物体在不同深度的大小。",
    source: {
      slides: "第 8–10 页",
      title: "空间、消失点与构图",
      note: "沿着画面的平行边找消失点。比较正对物体、从角上看、再抬头或低头时，哪些方向的边逐渐聚拢。回到 Blender，先改焦距，再试着改变相机位置或朝向。",
      images: [
        { filename: "image21.png", caption: "一点透视 · 第 8 页" },
        { filename: "image22.png", caption: "两点透视 · 第 8 页" },
        { filename: "image23.png", caption: "三点透视 · 第 9 页" },
      ],
    },
    steps: [
      "在大纲选中 Camera。数字键盘 0 切到相机视图，已经在相机视图时可跳过。",
      "在相机数据的 Lens 中，把 Focal Length 从 35 mm 改为 60 mm，比较取景范围。",
      "恢复 35 mm。鼠标回到视口，依次按 G、Z、Z，沿相机自身轴移动。比较近处与远处物体的大小比例。",
    ],
    question: "相机固定时，改焦距会改变近处和远处物体的大小比例吗？",
    answer:
      "固定机位时，焦距会放大或缩小取景。移动相机才会改变物体与相机的距离关系，进而改变画面中的相对大小。",
  },
  {
    id: "light",
    topic: "光影",
    title: "顺着主光找明暗",
    summary: "先追踪受光面和投影，再观察球面上明暗是怎样过渡的。",
    caption: "移动主光前的物体受光和地面投影。",
    source: {
      slides: "第 11 页",
      title: "用明暗交代结构",
      note: "比较伦勃朗的暗部与丢勒《枕头习作》较柔和的明暗。先指出最有助于辨认形体的明暗交界，再在 Blender 里只移动主光，看这种提示如何变化。",
      images: [
        { filename: "image27.webp", caption: "伦勃朗的明暗 · 第 11 页" },
        { filename: "image28.webp", caption: "丢勒《枕头习作》 · 第 11 页" },
      ],
    },
    steps: [
      "在大纲选中 Key Light。鼠标移进视口，使用渲染预览观察地面的影子。",
      "依次按 G、X，把主光沿横向移动，左键确认。保持物体和相机位置。",
      "比对移动前后：找出最亮的面、亮暗交界和地面投影。",
    ],
    question: "主光移到方体的另一侧，地面投影往哪里移动？",
    answer:
      "投影伸向背离光源的一侧。直面主光的面通常更亮，球面因为表面朝向连续变化，明暗过渡也更连续。",
  },
  {
    id: "material",
    topic: "材质",
    title: "用高光判断粗糙度",
    summary: "固定几何体、灯光和观察位置，比较粗糙度对高光的影响。",
    caption: "同一盏灯照在高粗糙度和低粗糙度球体上。",
    source: {
      slides: "第 14 页",
      title: "从反射观察材质 · Blender 延伸",
      note: "观察维梅尔《戴珍珠耳环的少女》中耳环集中的亮部，再看织物较宽、较柔和的亮部。以两种亮部为线索，在 Blender 里固定灯光与形体，单独改变球体粗糙度。",
      images: [{ filename: "image32.jpeg", caption: "维梅尔《戴珍珠耳环的少女》 · 第 14 页" }],
    },
    steps: [
      "在渲染预览中比较 Glossy 和 Matte 两个同尺寸球体，找出高光边界。",
      "在大纲选中 Glossy，打开材质属性，找到 Principled BSDF 的 Roughness。",
      "把粗糙度从 0.15 改到 0.75，观察两球高光是否变得更接近。",
    ],
    question: "只提高粗糙度时，高光的面积和边缘会怎样变化？",
    answer:
      "粗糙度较高时，反射分布更广，高光更宽、边缘更柔。亮区变化可以来自材质，而不需要改变物体形状。",
  },
] as const;

export type LessonId = (typeof blenderLessons)[number]["id"];
