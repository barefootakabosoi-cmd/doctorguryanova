import { ImageResponse } from "next/og";
import { readFile } from "fs/promises";
import { join } from "path";

export const alt = "Гурьянова Валентина Андреевна — онлайн-консультация невролога";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function openGraphImage() {
  const [photo, regular, bold] = await Promise.all([
    readFile(join(process.cwd(), "src/assets/images/doctor-about.jpg")),
    readFile(join(process.cwd(), "src/assets/fonts/Lato-Regular.ttf")),
    readFile(join(process.cwd(), "src/assets/fonts/Lato-Bold.ttf")),
  ]);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          background: "#F4F7F6",
        }}
      >
        <div
          style={{
            width: 690,
            padding: "64px 24px 56px 64px",
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div style={{ fontSize: 28, color: "#28665D", fontFamily: "Lato" }}>
            Онлайн-консультация невролога
          </div>
          <div
            style={{
              marginTop: 28,
              fontSize: 53,
              lineHeight: 1.12,
              fontWeight: 700,
              color: "#173F3A",
              fontFamily: "Lato",
            }}
          >
            Гурьянова Валентина Андреевна
          </div>
          <div
            style={{
              marginTop: 30,
              fontSize: 27,
              lineHeight: 1.5,
              color: "#52645F",
              fontFamily: "Lato",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <span>49 лет клинической практики</span>
            <span>Врач высшей категории</span>
          </div>
          <div
            style={{
              marginTop: "auto",
              paddingTop: 20,
              borderTop: "2px solid #C5A059",
              fontSize: 25,
              color: "#173F3A",
              fontFamily: "Lato",
            }}
          >
            doctorguryanova.ru
          </div>
        </div>
        <div
          style={{
            width: 510,
            height: "100%",
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "center",
            background: "#DDEAE5",
            overflow: "hidden",
          }}
        >
          <img
            src={`data:image/jpeg;base64,${photo.toString("base64")}`}
            width={430}
            height={573}
            style={{ objectFit: "contain" }}
            alt=""
          />
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: "Lato", data: regular, weight: 400 },
        { name: "Lato", data: bold, weight: 700 },
      ],
    }
  );
}
