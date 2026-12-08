import { Composition } from "remotion";
import { ADS } from "./ads";
import { AdVideo } from "./Ad";

export function Root() {
  return (
    <>
      {ADS.map((ad) => (
        <Composition key={ad.id} id={ad.id} component={AdVideo} defaultProps={{ ad }} durationInFrames={Math.round(ad.duration * 30)} fps={30} width={1080} height={1920} />
      ))}
    </>
  );
}
