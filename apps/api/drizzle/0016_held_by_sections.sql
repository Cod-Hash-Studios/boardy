-- squawk-ignore ban-drop-constraint -- added again below, in this transaction, every row the old rule allows allowed
ALTER TABLE "board_node" DROP CONSTRAINT "board_node_shape";--> statement-breakpoint
ALTER TABLE "board_node" ADD COLUMN "held" jsonb;--> statement-breakpoint
ALTER TABLE "screen" ADD COLUMN "held" jsonb;--> statement-breakpoint
ALTER TABLE "board_node" ADD CONSTRAINT "board_node_shape" CHECK (case "board_node"."kind"
        when 'zone' then "board_node"."parent_id" is null and "board_node"."depth" = 0 and "board_node"."object" is null
        when 'section' then "board_node"."depth" >= 1 and "board_node"."object" is null
        else "board_node"."depth" = 0 and "board_node"."held" is null and "board_node"."object" is not null and "board_node"."archived_at" is null
      end) NOT VALID;